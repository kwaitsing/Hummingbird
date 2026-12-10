import { serverError, t } from "../i18n";
import { parseLock, parseOpenRequests, type HubLock } from "./lock-state";
import { ballotSeqOf } from "./ballot-seq";

// Pure hub model: frame parsing, state reducer and toast text. No DOM, no React.
// The hub frames arrive on the controller socket (server docs/HUB.md). Timestamps are epoch milliseconds from the server clock.

export const VERDICT_MS = 2000;

export type HubMode = "probing" | "hub" | "direct";
export interface HubDevice { index: number; name: string }
export interface HubBridge {
  id: string;
  name: string;
  /** Profile description chosen by the slave ("" when none). Optional so older fixtures and servers still fit. */
  description?: string;
  /** URL path with ?v=<n>, relative to the server origin. */
  cover: string | null;
  devices: HubDevice[];
  /** Punishment ends at this time (ms), or null. */
  punishing: number | null;
  /** Chastity lock, or null (lib/lock-state.ts). Optional so older fixtures and servers still fit. */
  lock?: HubLock | null;
  /** Temporary-open requests by this slave so far: a permanent mark shown on its card. */
  openRequests?: number;
  /** Since when (ms) the slave's connection is gone while it may still resume; null or absent when connected. */
  away?: number | null;
  /** Seconds left of a punishment paused while the slave is away (it continues on resume), else null or absent. */
  punishPaused?: number | null;
}
export type PhotoPhase = "asking" | "voting" | "verdict";
export interface HubRequest {
  id: string;
  bridge: string;
  by: string;
  /** Punishment seconds. Null when the request was first seen through a `photo` event after a reconnect. */
  seconds: number | null;
  /** Answer deadline while asking; vote deadline while voting. */
  deadline: number;
  phase: PhotoPhase;
  /** Path on the server origin, set once the photo is uploaded. */
  url: string | null;
  approve: number;
  reject: number;
  result: "approved" | "rejected" | null;
  /** When a verdict stops being shown (ms). Null before the verdict. */
  shownUntil: number | null;
}
/** "review": the slave sent its proof photo and the masters review it (any reject fails it); "failed": rejected. */
export type TaskStatus = "voting" | "rejected" | "assigned" | "acknowledged" | "review" | "done" | "failed";
/** Proof review tally and deadline (kept after the verdict). */
export interface TaskReview {
  deadline: number;
  approve: number;
  reject: number;
}
/** A task proposed for one slave (server docs/HUB.md "Tasks"). */
export interface HubTask {
  id: string;
  bridge: string;
  /** Controller id of the proposer. */
  by: string;
  text: string;
  status: TaskStatus;
  /** Time limit in seconds from delivery, or null. */
  duration: number | null;
  createdAt: number;
  voteDeadline: number;
  approve: number;
  reject: number;
  assignedAt: number | null;
  /** Due time (ms) once delivered with a time limit. */
  due: number | null;
  updatedAt: number;
  /** Proof photo path (relative to the server origin) once the slave sent it, else null. */
  photo: string | null;
  /** Punishment in seconds if the proof is rejected. */
  punish: number | null;
  /** Proof review, from the upload on; null before. */
  review: TaskReview | null;
}
/**
 * This master's ballots in open votes, as the server counted them (`ballots` frame after the welcome and after each of
 * its ballots), plus optimistic entries for ballots just sent. A ballot lost with a dead socket disappears at the next
 * snapshot, so the buttons never show a vote the server does not have.
 */
export interface HubBallots {
  /** Photo request id → approve. */
  photos: Record<string, boolean>;
  /** Task id → approve, for the proposal vote. */
  tasks: Record<string, boolean>;
  /** Task id → approve, for the proof review. */
  reviews: Record<string, boolean>;
  /** Lock vote id → approve (opening/unlock) or seconds (extension). */
  locks: Record<string, boolean | number>;
}
export const emptyBallots = (): HubBallots => ({ photos: {}, tasks: {}, reviews: {}, locks: {} });

/** A ballot this master sent that the server has not answered yet (see lib/ballot-seq.ts). */
export interface PendingBallot {
  seq: number;
  kind: keyof HubBallots;
  id: string;
  value: boolean | number;
}

// What the buttons show: the server's snapshot with the ballots still in flight on top, oldest first.
const overlayBallots = (confirmed: HubBallots, pending: readonly PendingBallot[]): HubBallots =>
  pending.reduce<HubBallots>(
    (ballots, ballot) => ({ ...ballots, [ballot.kind]: { ...ballots[ballot.kind], [ballot.id]: ballot.value } }),
    confirmed,
  );

export interface HubModel {
  controller: string | null;
  /** Hub name from the server dashboard. Null before the welcome or when the server does not send it. */
  name: string | null;
  /** Hub description from the server dashboard ("" when none). Null before the welcome or from older servers. */
  description: string | null;
  bridges: HubBridge[];
  requests: Record<string, HubRequest>;
  tasks: Record<string, HubTask>;
  /** Shown ballots: `confirmedBallots` with `pendingBallots` on top. */
  ballots: HubBallots;
  /** The server's last `ballots` snapshot. */
  confirmedBallots: HubBallots;
  pendingBallots: PendingBallot[];
}

export type HubEvent =
  | { type: "hub"; controller: string; bridges: HubBridge[]; name?: string; description?: string }
  // Sent when the hub's name or description changes; older servers omit `description`.
  | { type: "hub.name"; name: string; description?: string }
  | { type: "bridge"; bridge: HubBridge }
  | { type: "bridge.removed"; id: string }
  | { type: "photo.requested"; request: string; bridge: string; by: string; seconds: number; deadline: number }
  | { type: "photo.rejected"; request: string; reason: "rejected" | "timeout" }
  | { type: "photo"; request: string; bridge: string; url: string; deadline: number }
  | { type: "vote"; request: string; approve: number; reject: number }
  | { type: "verdict"; request: string; result: "approved" | "rejected"; approve: number; reject: number }
  | { type: "punish"; bridge: string; until: number }
  | { type: "punish.end"; bridge: string }
  | { type: "tasks"; tasks: HubTask[] }
  | { type: "task"; task: HubTask }
  | { type: "task.removed"; id: string }
  // `seq`: the ballot frame it answers (lib/ballot-seq.ts), or null for the snapshot after the welcome or a proposal.
  | { type: "ballots"; ballots: HubBallots; seq: number | null }
  // This master's own ballot, sent (optimistic until the server's snapshot numbered `seq` or later).
  | { type: "ballot"; seq: number; kind: keyof HubBallots; id: string; value: boolean | number }
  // The socket closed; open photo requests are replayed after the next welcome.
  | { type: "closed" }
  // `ballot`: the refused ballot frame's number, if it was one.
  | { type: "error"; message: string; ballot?: number }
  | { type: "pong" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

const parseDevice = (value: unknown): HubDevice | null => {
  if (!isRecord(value)) return null;
  const index = finite(value.index);
  const name = text(value.name);
  return index === null || name === null ? null : { index, name };
};

const parseBridge = (value: unknown): HubBridge | null => {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const name = text(value.name);
  const devicesRaw = value.devices;
  if (id === null || name === null || !Array.isArray(devicesRaw)) return null;
  const cover = value.cover === null ? null : text(value.cover);
  if (cover === null && value.cover !== null) return null;
  const punishing = value.punishing === null ? null : finite(value.punishing);
  if (punishing === null && value.punishing !== null) return null;
  const devices: HubDevice[] = [];
  for (const entry of devicesRaw) {
    const device = parseDevice(entry);
    if (device === null) return null;
    devices.push(device);
  }
  if (value.description !== undefined && typeof value.description !== "string") return null;
  return {
    id,
    name,
    ...(typeof value.description === "string" ? { description: value.description } : {}),
    cover,
    devices,
    punishing,
    // Only set when the server sends them (older servers have no locks).
    ...(value.lock !== undefined ? { lock: parseLock(value.lock) } : {}),
    ...(value.openRequests !== undefined ? { openRequests: parseOpenRequests(value.openRequests) } : {}),
    // Only set when the server sends them (servers with slave resume).
    ...(value.away !== undefined ? { away: finite(value.away) } : {}),
    ...(value.punishPaused !== undefined ? { punishPaused: finite(value.punishPaused) } : {}),
  };
};

const parseBridges = (value: unknown): HubBridge[] | null => {
  if (!Array.isArray(value)) return null;
  const bridges: HubBridge[] = [];
  for (const entry of value) {
    const bridge = parseBridge(entry);
    if (bridge === null) return null;
    bridges.push(bridge);
  }
  return bridges;
};

const TASK_STATUSES: readonly TaskStatus[] = ["voting", "rejected", "assigned", "acknowledged", "review", "done", "failed"];

const parseReview = (value: unknown): TaskReview | null | undefined => {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return undefined;
  const deadline = finite(value.deadline);
  const approve = finite(value.approve);
  const reject = finite(value.reject);
  return deadline === null || approve === null || reject === null ? undefined : { deadline, approve, reject };
};
const nullableFinite = (value: unknown): number | null | undefined => (value === null ? null : finite(value) ?? undefined);

const parseTask = (value: unknown): HubTask | null => {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const bridge = text(value.bridge);
  const by = text(value.by);
  const body = text(value.text);
  const status = TASK_STATUSES.find((candidate) => candidate === value.status);
  const createdAt = finite(value.createdAt);
  const voteDeadline = finite(value.voteDeadline);
  const approve = finite(value.approve);
  const reject = finite(value.reject);
  const updatedAt = finite(value.updatedAt);
  const duration = nullableFinite(value.duration);
  const assignedAt = nullableFinite(value.assignedAt);
  const due = nullableFinite(value.due);
  if (id === null || bridge === null || by === null || body === null || status === undefined) return null;
  if (createdAt === null || voteDeadline === null || approve === null || reject === null || updatedAt === null) return null;
  if (duration === undefined || assignedAt === undefined || due === undefined) return null;
  // Older servers omit the proof photo.
  const photo = value.photo === undefined || value.photo === null ? null : text(value.photo);
  if (photo === null && value.photo !== undefined && value.photo !== null) return null;
  const punish = value.punish === undefined ? null : finite(value.punish);
  const review = parseReview(value.review);
  if (review === undefined) return null;
  return { id, bridge, by, text: body, status, duration, createdAt, voteDeadline, approve, reject, assignedAt, due, updatedAt, photo, punish, review };
};

// Parses one hub frame (raw string or already-decoded JSON). Unknown or malformed frames return null.
export const parseHubMessage = (raw: unknown): HubEvent | null => {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isRecord(data)) return null;
  switch (data.type) {
    case "hub": {
      const controller = text(data.controller);
      const bridges = parseBridges(data.bridges);
      const name = text(data.name);
      const description = text(data.description);
      return controller === null || bridges === null
        ? null
        : { type: "hub", controller, bridges, ...(name === null ? {} : { name }), ...(description === null ? {} : { description }) };
    }
    case "hub.name": {
      const name = text(data.name);
      const description = text(data.description);
      if (name === null || (data.description !== undefined && description === null)) return null;
      return { type: "hub.name", name, ...(description === null ? {} : { description }) };
    }
    case "bridge": {
      const bridge = parseBridge(data.bridge);
      return bridge === null ? null : { type: "bridge", bridge };
    }
    case "bridge.removed": {
      const id = text(data.id);
      return id === null ? null : { type: "bridge.removed", id };
    }
    case "photo.requested": {
      const request = text(data.request);
      const bridge = text(data.bridge);
      const by = text(data.by);
      const seconds = finite(data.seconds);
      const deadline = finite(data.deadline);
      if (request === null || bridge === null || by === null || seconds === null || deadline === null) return null;
      return { type: "photo.requested", request, bridge, by, seconds, deadline };
    }
    case "photo.rejected": {
      const request = text(data.request);
      if (request === null || (data.reason !== "rejected" && data.reason !== "timeout")) return null;
      return { type: "photo.rejected", request, reason: data.reason };
    }
    case "photo": {
      const request = text(data.request);
      const bridge = text(data.bridge);
      const url = text(data.url);
      const deadline = finite(data.deadline);
      if (request === null || bridge === null || url === null || deadline === null) return null;
      return { type: "photo", request, bridge, url, deadline };
    }
    case "vote": {
      const request = text(data.request);
      const approve = finite(data.approve);
      const reject = finite(data.reject);
      if (request === null || approve === null || reject === null) return null;
      return { type: "vote", request, approve, reject };
    }
    case "verdict": {
      const request = text(data.request);
      const approve = finite(data.approve);
      const reject = finite(data.reject);
      if (request === null || approve === null || reject === null) return null;
      if (data.result !== "approved" && data.result !== "rejected") return null;
      return { type: "verdict", request, result: data.result, approve, reject };
    }
    case "punish": {
      const bridge = text(data.bridge);
      const until = finite(data.until);
      return bridge === null || until === null ? null : { type: "punish", bridge, until };
    }
    case "punish.end": {
      const bridge = text(data.bridge);
      return bridge === null ? null : { type: "punish.end", bridge };
    }
    case "tasks": {
      if (!Array.isArray(data.tasks)) return null;
      const tasks: HubTask[] = [];
      for (const entry of data.tasks) {
        const task = parseTask(entry);
        if (task === null) return null;
        tasks.push(task);
      }
      return { type: "tasks", tasks };
    }
    case "task": {
      const task = parseTask(data.task);
      return task === null ? null : { type: "task", task };
    }
    case "task.removed": {
      const id = text(data.id);
      return id === null ? null : { type: "task.removed", id };
    }
    case "ballots": {
      const photos = booleanRecord(data.photos);
      const tasks = booleanRecord(data.tasks);
      const reviews = booleanRecord(data.reviews);
      const locks = lockBallotRecord(data.locks);
      if (photos === null || tasks === null || reviews === null || locks === null) return null;
      return { type: "ballots", ballots: { photos, tasks, reviews, locks }, seq: ballotSeqOf(data) };
    }
    case "closed":
      return { type: "closed" };
    case "error": {
      const message = text(data.message);
      const ballot = ballotSeqOf(data);
      return message === null ? null : { type: "error", message, ...(ballot === null ? {} : { ballot }) };
    }
    case "pong":
      return { type: "pong" };
    default:
      return null;
  }
};

// A missing field (older server) is an empty record.
const booleanRecord = (value: unknown): Record<string, boolean> | null => {
  if (value === undefined) return {};
  if (!isRecord(value)) return null;
  return Object.values(value).every((entry) => typeof entry === "boolean") ? (value as Record<string, boolean>) : null;
};

const lockBallotRecord = (value: unknown): Record<string, boolean | number> | null => {
  if (value === undefined) return {};
  if (!isRecord(value)) return null;
  return Object.values(value).every((entry) => typeof entry === "boolean" || finite(entry) !== null)
    ? (value as Record<string, boolean | number>)
    : null;
};

export const emptyModel = (): HubModel => ({
  controller: null, name: null, description: null, bridges: [], requests: {}, tasks: {},
  ballots: emptyBallots(), confirmedBallots: emptyBallots(), pendingBallots: [],
});

const withBallots = (model: HubModel, confirmedBallots: HubBallots, pendingBallots: PendingBallot[]): HubModel => ({
  ...model, confirmedBallots, pendingBallots, ballots: overlayBallots(confirmedBallots, pendingBallots),
});

const patchRequest = (model: HubModel, id: string, patch: (request: HubRequest) => HubRequest): HubModel => {
  const current = model.requests[id];
  if (!current) return model;
  return { ...model, requests: { ...model.requests, [id]: patch(current) } };
};

const removeTask = (model: HubModel, id: string): HubModel => {
  if (!model.tasks[id]) return model;
  const tasks = { ...model.tasks };
  delete tasks[id];
  return { ...model, tasks };
};

const applyEvent = (model: HubModel, event: HubEvent, now: number): HubModel => {
  switch (event.type) {
    case "hub":
      // Tasks follow the welcome in their own `tasks` frame.
      return {
        controller: event.controller,
        name: event.name ?? null,
        description: event.description ?? null,
        bridges: event.bridges,
        requests: {},
        tasks: {},
        // The server's `ballots` snapshot follows the welcome. Frames sent on the old socket are gone with it.
        ballots: emptyBallots(),
        confirmedBallots: emptyBallots(),
        pendingBallots: [],
      };
    case "hub.name":
      return { ...model, name: event.name, ...(event.description === undefined ? {} : { description: event.description }) };
    case "bridge": {
      const exists = model.bridges.some((bridge) => bridge.id === event.bridge.id);
      const bridges = exists
        ? model.bridges.map((bridge) => (bridge.id === event.bridge.id ? event.bridge : bridge))
        : [...model.bridges, event.bridge];
      return { ...model, bridges };
    }
    case "bridge.removed": {
      const requests = Object.fromEntries(Object.entries(model.requests).filter(([, request]) => request.bridge !== event.id));
      return { ...model, bridges: model.bridges.filter((bridge) => bridge.id !== event.id), requests };
    }
    case "photo.requested":
      return {
        ...model,
        requests: {
          ...model.requests,
          [event.request]: {
            id: event.request,
            bridge: event.bridge,
            by: event.by,
            seconds: event.seconds,
            deadline: event.deadline,
            phase: "asking",
            url: null,
            approve: 0,
            reject: 0,
            result: null,
            shownUntil: null,
          },
        },
      };
    case "photo.rejected": {
      const requests = Object.fromEntries(Object.entries(model.requests).filter(([id]) => id !== event.request));
      return { ...model, requests };
    }
    case "photo": {
      const existing = model.requests[event.request];
      const base: HubRequest = existing ?? {
        id: event.request,
        bridge: event.bridge,
        by: "",
        seconds: null,
        deadline: event.deadline,
        phase: "voting",
        url: null,
        approve: 0,
        reject: 0,
        result: null,
        shownUntil: null,
      };
      return {
        ...model,
        requests: { ...model.requests, [event.request]: { ...base, phase: "voting", url: event.url, deadline: event.deadline } },
      };
    }
    case "vote":
      return patchRequest(model, event.request, (request) =>
        request.phase === "voting" ? { ...request, approve: event.approve, reject: event.reject } : request,
      );
    case "verdict":
      return patchRequest(model, event.request, (request) => ({
        ...request,
        phase: "verdict",
        result: event.result,
        approve: event.approve,
        reject: event.reject,
        shownUntil: now + VERDICT_MS,
      }));
    case "punish":
      return {
        ...model,
        bridges: model.bridges.map((bridge) => (bridge.id === event.bridge ? { ...bridge, punishing: event.until } : bridge)),
      };
    case "punish.end":
      return {
        ...model,
        bridges: model.bridges.map((bridge) => (bridge.id === event.bridge ? { ...bridge, punishing: null } : bridge)),
      };
    case "tasks":
      return { ...model, tasks: Object.fromEntries(event.tasks.filter((task) => task.status !== "rejected").map((task) => [task.id, task])) };
    case "task": {
      // A rejected proposal is final and leaves the list (hubToast announces it).
      if (event.task.status === "rejected") return removeTask(model, event.task.id);
      return { ...model, tasks: { ...model.tasks, [event.task.id]: event.task } };
    }
    case "task.removed":
      return removeTask(model, event.id);
    case "ballots": {
      // Everything up to `seq` is in this snapshot; later ballots are still in flight.
      const seq = event.seq;
      const pending = seq === null ? model.pendingBallots : model.pendingBallots.filter((ballot) => ballot.seq > seq);
      return withBallots(model, event.ballots, pending);
    }
    case "ballot":
      return withBallots(model, model.confirmedBallots, [
        ...model.pendingBallots.filter((ballot) => !(ballot.kind === event.kind && ballot.id === event.id)),
        { seq: event.seq, kind: event.kind, id: event.id, value: event.value },
      ]);
    case "closed":
      // Votes cannot be cast while offline; the server replays open requests and ballots after the next welcome.
      // Verdicts still on screen stay until their window ends. Ballots still in flight may be lost with the socket, so
      // only the server's last snapshot is shown.
      return {
        ...withBallots(model, model.confirmedBallots, []),
        requests: Object.fromEntries(Object.entries(model.requests).filter(([, request]) => request.phase === "verdict")),
      };
    case "error":
      // A refused ballot (vote closed, bad value): show the server's state again.
      return event.ballot === undefined
        ? model
        : withBallots(model, model.confirmedBallots, model.pendingBallots.filter((ballot) => ballot.seq !== event.ballot));
    case "pong":
      return model;
  }
};

// Drops verdicts whose display window has ended.
export const pruneHub = (model: HubModel, now: number): HubModel => {
  const expired = Object.values(model.requests).some((request) => request.shownUntil !== null && request.shownUntil <= now);
  if (!expired) return model;
  const requests = Object.fromEntries(
    Object.entries(model.requests).filter(([, request]) => request.shownUntil === null || request.shownUntil > now),
  );
  return { ...model, requests };
};

// Applies one event. `now` is used only to start the verdict window and to prune expired verdicts.
export const reduceHub = (model: HubModel, event: HubEvent, now: number): HubModel => pruneHub(applyEvent(model, event, now), now);

export const bridgeName = (model: HubModel, id: string | undefined): string =>
  model.bridges.find((bridge) => bridge.id === id)?.name ?? t("hub.slave");

// Toast text for events that need the state before they are applied. Null when no toast is wanted.
export const hubToast = (event: HubEvent, model: HubModel): string | null => {
  if (event.type === "error") return serverError(event.message);
  if (event.type === "photo.rejected") {
    const name = bridgeName(model, model.requests[event.request]?.bridge);
    return t(event.reason === "timeout" ? "hub.timedOut" : "hub.refused", { name });
  }
  if (event.type === "task") {
    const previous = model.tasks[event.task.id]?.status;
    const name = bridgeName(model, event.task.bridge);
    if (event.task.status === "rejected") return t("hub.taskRejected", { name });
    if (event.task.status === "assigned" && previous === "voting") return t("hub.taskAssigned", { name });
    const changed = previous !== undefined && previous !== event.task.status;
    if (event.task.status === "review" && changed) return t("hub.taskReview", { name });
    if (event.task.status === "done" && changed) return t("hub.taskDone", { name });
    if (event.task.status === "failed" && changed) return t("hub.taskFailed", { name });
  }
  return null;
};

// Tasks for one slave: open votes and reviews first, then open tasks, then finished ones; oldest first within each group.
const TASK_ORDER: Record<TaskStatus, number> = { voting: 0, review: 0, assigned: 1, acknowledged: 1, done: 2, failed: 2, rejected: 3 };
export const tasksFor = (tasks: Record<string, HubTask>, bridge: string): HubTask[] =>
  Object.values(tasks)
    .filter((task) => task.bridge === bridge)
    .sort((a, b) => TASK_ORDER[a.status] - TASK_ORDER[b.status] || a.createdAt - b.createdAt);

// Task proposals still open for voting, earliest deadline first.
export const votingTasks = (tasks: Record<string, HubTask>): HubTask[] =>
  Object.values(tasks)
    .filter((task) => task.status === "voting")
    .sort((a, b) => a.voteDeadline - b.voteDeadline);

// Proof photos under review, earliest deadline first.
export const reviewTasks = (tasks: Record<string, HubTask>): HubTask[] =>
  Object.values(tasks)
    .filter((task) => task.status === "review" && task.review !== null)
    .sort((a, b) => (a.review?.deadline ?? 0) - (b.review?.deadline ?? 0));

// Punishment preset for task proposals; same default as the server (DEFAULT_TASK_PUNISH_SECONDS).
export const DEFAULT_TASK_PUNISH_SECONDS = 30;

// Same limits as the server (hub-task.m.ts).
export const MAX_TASK_TEXT_LENGTH = 500;
export const MAX_TASK_DURATION_SECONDS = 7 * 24 * 60 * 60;

// The bridge's open request (asking or voting), if any. Verdicts are not pending.
export const pendingFor = (requests: Record<string, HubRequest>, bridge: string): HubRequest | undefined =>
  Object.values(requests).find((request) => request.bridge === bridge && request.phase !== "verdict");

// Photos to show as overlays: open votes and verdicts still inside their window, earliest deadline first.
export const visiblePhotos = (requests: Record<string, HubRequest>, now: number): HubRequest[] =>
  Object.values(requests)
    .filter((request) => request.phase === "voting" || (request.phase === "verdict" && request.shownUntil !== null && request.shownUntil > now))
    .sort((a, b) => a.deadline - b.deadline);

// Absolute image URL on the server origin for a server path such as /control/<key>/cover/<id>?v=2.
export const imageUrlFor = (origin: string, path: string): string => new URL(path, origin).href;
