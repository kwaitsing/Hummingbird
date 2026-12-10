import { randomBytes } from "node:crypto";
import { masterIds, tallyVotes, voteDecided } from "@model/hub-vote.m";
import {
  broadcastControllers,
  findBridge,
  send,
  type Controller,
  type HubTask,
  type Link,
  type PhotoImage,
  type Room,
} from "@model/hub.m";
import { taskPhotoPath } from "@model/hub-view.m";
import { startPunishment } from "@model/hub-punish.m";

// Tasks: a controller proposes a free-text task for one bridge, the controllers vote (majority), and an approved
// task is delivered to that bridge. The bridge acknowledges it and finishes it by uploading a proof photo (HTTP, see
// hub.c.ts). The proof needs at least one approval and no rejects; otherwise the task fails and the bridge is punished.
// Everything, photos included, lives in memory only. Wire format in docs/HUB.md ("Tasks").

// Longer than the 5 s photo vote: the others need time to read the text (or look at the proof). Used for both the
// proposal vote and the proof review; both resolve early once decided (every connected master voted, or — review
// only — any master rejected).
export const TASK_VOTE_WINDOW_MS = 30_000;
export const MAX_TASK_TEXT_LENGTH = 500;
// Optional time limit, counted from delivery: 1 s to 7 days.
export const MAX_TASK_DURATION_SECONDS = 7 * 24 * 60 * 60;
// Punishment when the proof is rejected, unless the proposal sets `punish`. Like photo `seconds`: no upper limit.
export const DEFAULT_TASK_PUNISH_SECONDS = 30;
// Tasks kept per bridge (voting, open, under review and finished). Finished tasks are dropped oldest first.
export const MAX_TASKS_PER_BRIDGE = 20;

export type TaskStatus = HubTask["status"];

const newTaskId = () => randomBytes(8).toString("hex");

const finished = (task: HubTask) => task.status === "done" || task.status === "failed";

// Trimmed text of 1–500 code points. Line breaks and tabs are allowed, other control characters are not.
export const parseTaskText = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n?/g, "\n").trim();
  const length = Array.from(text).length;
  if (length < 1 || length > MAX_TASK_TEXT_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return null;
  return text;
};

const reviewView = (task: HubTask) => {
  if (task.reviewDeadline === null) return null;
  const tally = tallyVotes(task.reviewVotes, "veto");
  return { deadline: task.reviewDeadline, approve: tally.approve, reject: tally.reject };
};

export const taskView = (roomState: Room, task: HubTask) => {
  const tally = tallyVotes(task.votes);
  return {
    id: task.id,
    bridge: task.bridgeId,
    by: task.by,
    text: task.text,
    status: task.status,
    duration: task.duration,
    punish: task.punish,
    createdAt: task.createdAt,
    voteDeadline: task.voteDeadline,
    approve: tally.approve,
    reject: tally.reject,
    assignedAt: task.assignedAt,
    due: task.due,
    updatedAt: task.updatedAt,
    // Proof photo path (controller key route), or null until the bridge uploads it.
    photo: task.photo ? taskPhotoPath(roomState, task.id) : null,
    // Proof review deadline and tally (kept after the verdict), or null before the upload.
    review: reviewView(task),
  };
};

// What the bridge sees: no vote details, no controller ids.
const bridgeTaskView = (task: HubTask) => ({
  id: task.id,
  text: task.text,
  status: task.status,
  assignedAt: task.assignedAt,
  due: task.due,
  // Whether a proof photo is stored; the bridge fetches it from its own join-key route.
  photo: task.photo !== null,
  reviewDeadline: task.reviewDeadline,
});

export const taskViews = (roomState: Room) =>
  [...roomState.tasks.values()].sort((a, b) => a.createdAt - b.createdAt).map(task => taskView(roomState, task));

const publishTask = (roomState: Room, task: HubTask) => {
  broadcastControllers(roomState, { type: "task", task: taskView(roomState, task) });
};

const tasksOf = (roomState: Room, link: Link) => [...roomState.tasks.values()].filter(task => task.link === link);

// Makes room for one more task on a bridge by dropping its oldest finished task. False when every slot is in use.
const makeRoom = (roomState: Room, link: Link) => {
  const tasks = tasksOf(roomState, link);
  if (tasks.length < MAX_TASKS_PER_BRIDGE) return true;
  const oldest = tasks.filter(finished).sort((a, b) => a.updatedAt - b.updatedAt)[0];
  if (!oldest) return false;
  oldest.photo = null;
  roomState.tasks.delete(oldest.id);
  broadcastControllers(roomState, { type: "task.removed", id: oldest.id });
  return true;
};

const publishStatus = (roomState: Room, task: HubTask) => {
  task.updatedAt = Date.now();
  publishTask(roomState, task);
  if (task.link.ready) send(task.link.socket, { type: "task", task: bridgeTaskView(task) });
};

const finishTaskVote = (roomState: Room, task: HubTask) => {
  if (task.status !== "voting" || roomState.tasks.get(task.id) !== task) return;
  clearTimeout(task.timer);
  task.timer = undefined;
  const now = Date.now();
  task.updatedAt = now;
  if (tallyVotes(task.votes).result === "rejected") {
    task.status = "rejected";
    publishTask(roomState, task);
    roomState.tasks.delete(task.id);
    return;
  }
  task.status = "assigned";
  task.assignedAt = now;
  task.due = task.duration === null ? null : now + task.duration * 1000;
  publishStatus(roomState, task);
};

// Reject votes veto approval. If nobody approves before the deadline, the task also fails.
const finishReview = (roomState: Room, task: HubTask) => {
  if (task.status !== "review" || roomState.tasks.get(task.id) !== task) return;
  clearTimeout(task.timer);
  task.timer = undefined;
  const { approve, reject } = tallyVotes(task.reviewVotes, "veto");
  const failed = approve === 0 || reject > 0;
  task.status = failed ? "failed" : "done";
  publishStatus(roomState, task);
  if (failed) startPunishment(roomState, task.link, task.punish);
};

// Resolves a proposal or review before its deadline once it is decided (see voteDecided): every connected master voted
// (e.g. all approved), or — reviews only, veto rule — any master rejected.
const closeIfDecided = (roomState: Room, task: HubTask) => {
  const voters = masterIds(roomState);
  if (task.status === "voting" && voteDecided(task.votes, voters)) finishTaskVote(roomState, task);
  else if (task.status === "review" && voteDecided(task.reviewVotes, voters, "veto")) finishReview(roomState, task);
};

// A master disconnected: the remaining ones may all have voted now.
export const recheckTaskVotes = (roomState: Room) => {
  for (const task of [...roomState.tasks.values()]) closeIfDecided(roomState, task);
};

// A controller proposes a task. The proposer's own vote counts as approval.
export const proposeTask = (
  roomState: Room,
  controller: Controller,
  bridgeId: string,
  text: string,
  duration: number | null,
  punish: number = DEFAULT_TASK_PUNISH_SECONDS,
) => {
  const link = findBridge(roomState, bridgeId);
  // Same visibility as the bridge list: a bridge without a name and cover is not shown to controllers.
  if (!link || !link.ready || !link.profileSet || !link.cover) throw new Error("Slave not found");
  if (!makeRoom(roomState, link)) throw new Error("Slave has too many open tasks");
  const now = Date.now();
  const task: HubTask = {
    id: newTaskId(),
    link,
    bridgeId,
    by: controller.id,
    text,
    duration,
    status: "voting",
    votes: new Map([[controller.id, true]]),
    punish,
    reviewVotes: new Map(),
    reviewDeadline: null,
    createdAt: now,
    voteDeadline: now + TASK_VOTE_WINDOW_MS,
    assignedAt: null,
    due: null,
    updatedAt: now,
    photo: null,
  };
  roomState.tasks.set(task.id, task);
  task.timer = setTimeout(() => finishTaskVote(roomState, task), TASK_VOTE_WINDOW_MS);
  publishTask(roomState, task);
  closeIfDecided(roomState, task);
};

export const isTask = (roomState: Room, id: string) => roomState.tasks.has(id);

// This master's ballots on open task votes: proposals (`tasks`) and proof reviews (`reviews`), task id → approve.
export const taskBallots = (roomState: Room, controllerId: string) => {
  const tasks: Record<string, boolean> = {};
  const reviews: Record<string, boolean> = {};
  for (const task of roomState.tasks.values()) {
    const proposal = task.votes.get(controllerId);
    const review = task.reviewVotes.get(controllerId);
    if (task.status === "voting" && proposal !== undefined) tasks[task.id] = proposal;
    if (task.status === "review" && review !== undefined) reviews[task.id] = review;
  }
  return { tasks, reviews };
};

// One ballot per controller, re-voting replaces it. While "voting" it is a proposal vote (majority, tie approves);
// while "review" it is the proof review (veto: any reject fails the task).
export const castTaskVote = (roomState: Room, controller: Controller, taskId: string, approve: boolean) => {
  const task = roomState.tasks.get(taskId);
  if (task?.status === "voting") {
    if (Date.now() >= task.voteDeadline) throw new Error("Voting has closed");
    task.votes.set(controller.id, approve);
  } else if (task?.status === "review" && task.reviewDeadline !== null) {
    if (Date.now() >= task.reviewDeadline) throw new Error("Voting has closed");
    task.reviewVotes.set(controller.id, approve);
  } else {
    throw new Error("No open vote for this task");
  }
  publishTask(roomState, task);
  closeIfDecided(roomState, task);
};

// The slave is back after being away since `awaySince`: time limits do not run while it is gone, so each open task's
// due time moves later by the part of the absence after its delivery. The slave gets every delivered task again (its
// app lost them with the socket, or missed deliveries made meanwhile); masters get the moved ones.
export const resumeTasks = (roomState: Room, link: Link, awaySince: number) => {
  const now = Date.now();
  const tasks = tasksOf(roomState, link).sort((a, b) => a.createdAt - b.createdAt);
  for (const task of tasks) {
    const open = task.status === "assigned" || task.status === "acknowledged";
    if (open && task.due !== null && task.assignedAt !== null) {
      const shift = now - Math.max(awaySince, task.assignedAt);
      if (shift > 0) {
        task.due += shift;
        task.updatedAt = now;
        publishTask(roomState, task);
      }
    }
    if (task.status !== "voting" && task.status !== "rejected") send(link.socket, { type: "task", task: bridgeTaskView(task) });
  }
};

// A task delivered to this bridge (anything after the proposal vote passed), or undefined.
const deliveredTask = (roomState: Room, link: Link, taskId: string) => {
  const task = roomState.tasks.get(taskId);
  return task && task.link === link && task.status !== "voting" && task.status !== "rejected" ? task : undefined;
};

// The bridge acknowledges one of its delivered tasks. Returns false for an unknown or undelivered task.
export const acknowledgeTask = (roomState: Room, link: Link, taskId: string) => {
  const task = deliveredTask(roomState, link, taskId);
  if (!task) return false;
  // Acknowledging twice, or after the proof was sent, is a no-op.
  if (task.status !== "assigned") return true;
  task.status = "acknowledged";
  publishStatus(roomState, task);
  return true;
};

// Whether the bridge may upload a proof photo: the task is still open, its proof was already sent, or it is not a
// task delivered to this bridge.
export type ProofState = "open" | "sent" | "unknown";

export const proofState = (roomState: Room, link: Link, taskId: string): ProofState => {
  const task = deliveredTask(roomState, link, taskId);
  if (!task) return "unknown";
  return task.status === "assigned" || task.status === "acknowledged" ? "open" : "sent";
};

// The bridge sends the proof photo for an open task, which starts the controllers' review. One photo per task.
export const submitProof = (roomState: Room, link: Link, taskId: string, image: PhotoImage): ProofState | "submitted" => {
  const state = proofState(roomState, link, taskId);
  const task = roomState.tasks.get(taskId);
  if (state !== "open" || !task) return state;
  task.photo = image;
  task.status = "review";
  task.reviewDeadline = Date.now() + TASK_VOTE_WINDOW_MS;
  task.timer = setTimeout(() => finishReview(roomState, task), TASK_VOTE_WINDOW_MS);
  publishStatus(roomState, task);
  return "submitted";
};

// A task's proof photo, for the controllers of its room.
export const taskPhoto = (roomState: Room, taskId: string): PhotoImage | null => roomState.tasks.get(taskId)?.photo ?? null;

// A task's proof photo, for the bridge that took it.
export const ownTaskPhoto = (roomState: Room, link: Link, taskId: string): PhotoImage | null => {
  const task = roomState.tasks.get(taskId);
  return task && task.link === link ? task.photo : null;
};

// A bridge that disconnects takes its tasks with it (its next link gets a new bridge id), including running votes and
// reviews (no punishment then). `bridge.removed` alone is not enough for controllers: it is also sent while a bridge
// has no cover.
export const dropTasks = (roomState: Room, link: Link) => {
  for (const task of tasksOf(roomState, link)) {
    clearTimeout(task.timer);
    task.photo = null;
    roomState.tasks.delete(task.id);
    broadcastControllers(roomState, { type: "task.removed", id: task.id });
  }
};
