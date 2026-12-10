import { isInteger } from "@misc/guards";
import type { Feature } from "@model/config.m";
import type { Punishment } from "@model/punishment.m";

// `ping` and `terminate` exist on Bun's server sockets; test doubles may leave them out.
export type Socket = {
  send(data: string): unknown;
  close(code?: number, reason?: string): unknown;
  ping?(): unknown;
  terminate?(): unknown;
};
export type TimerHandle = ReturnType<typeof setTimeout>;

export const READ_TIMEOUT_MS = 5000;

export interface Cover {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
  version: number;
}

export interface PhotoImage {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
}

export interface PhotoRequest {
  id: string;
  link: Link;
  bridgeId: string;
  by: string;
  seconds: number;
  image: PhotoImage | null;
  votes: Map<string, boolean>;
  deadline: number;
  // The bridge must upload or reject by answerDeadline (ms). cancelAnswer stops that wait once it is answered.
  answerDeadline: number;
  cancelAnswer?: () => void;
  // Set when the answer deadline passed without an answer. The request is kept briefly so late uploads get 409.
  expired: boolean;
  // While the bridge is away (hub-resume.m.ts) the answer wait is paused: the time that was left, else null.
  pausedAnswerMs: number | null;
  // Scheduled for the vote deadline while voting, then for photo retention after the verdict.
  timer?: TimerHandle;
}

export interface HubTask {
  id: string;
  link: Link;
  bridgeId: string;
  // Controller id of the proposer.
  by: string;
  text: string;
  // Time limit in seconds from delivery, or null.
  duration: number | null;
  status: "voting" | "rejected" | "assigned" | "acknowledged" | "review" | "done" | "failed";
  // Proposal ballots (majority rule).
  votes: Map<string, boolean>;
  // Punishment in seconds if the proof photo is rejected.
  punish: number;
  // Proof review ballots (veto rule) and their deadline, from the proof upload on; null before.
  reviewVotes: Map<string, boolean>;
  reviewDeadline: number | null;
  createdAt: number;
  voteDeadline: number;
  assignedAt: number | null;
  // assignedAt + duration, once delivered.
  due: number | null;
  updatedAt: number;
  // Proof photo the bridge uploaded to finish the task. Set when review starts, freed with the task.
  photo: PhotoImage | null;
  // Vote window timer while voting or under review.
  timer?: TimerHandle;
}

// Masters vote on which slave gets punished (hub-punish-vote.m.ts). Memory only.
export interface PunishVote {
  id: string;
  // Controller id of the master who started it.
  by: string;
  // Punishment length for the winner, in seconds.
  seconds: number;
  // Bridge ids that can be voted for; a candidate that disconnects is dropped.
  candidates: string[];
  // Controller id → chosen bridge id. Re-voting replaces the ballot. In a yes/no vote "" means "no" (spare).
  choices: Map<string, string>;
  // A single channel's vote: yes/no on its one slave, who is punished only if more than half of the masters say yes.
  single: boolean;
  createdAt: number;
  deadline: number;
  timer?: TimerHandle;
}

export interface Link {
  socket: Socket;
  agent: string;
  connectedAt: number;
  ready: boolean;
  timer?: TimerHandle;
  // Server-assigned 8-hex id. Every link has one: a single (direct) channel is a hub limited to one slave. Typed
  // nullable for older call sites; isBridgeLink narrows it.
  bridgeId: string | null;
  // The one slave of a single (direct) channel: replaced by a new connection, toy names without a bridge prefix,
  // device indexes stable across reconnects, and no group name or description.
  single: boolean;
  name: string;
  // Free-text profile description chosen by the slave ("" when none).
  description: string;
  profileSet: boolean;
  cover: Cover | null;
  coverVersion: number;
  pending: PhotoRequest | null;
  punishment: Punishment | null;
  // Set (ms) when the socket dropped and the link waits for the slave to resume (hub-resume.m.ts), else null. The link
  // keeps its id, profile, tasks and requests meanwhile; its toys are gone until the slave announces them again.
  away: number | null;
  // Punishment time left when it was paused for an absence (ms); it continues on resume. 0 when none.
  pausedPunishMs: number;
}

export type BridgeLink = Link & { bridgeId: string };

export interface Device {
  // Room-unique key: the local id on a single channel, "<bridgeId>/<id>" on a hub.
  key: string;
  // Local device id, as the end device named it.
  id: string;
  link: Link;
  index: number;
  localName: string;
  // Name shown to controllers; hubs (not single channels) prefix the bridge name.
  name: string;
  protocol: string;
  identifier: string | null;
  battery?: number | null;
  features: Feature[];
}

// A controller WebSocket (Hummingbird controller protocol). It only receives broadcasts once its hello is accepted.
export interface Controller {
  socket: Socket;
  id: string;
  agent: string;
  connectedAt: number;
  ready: boolean;
  timer?: TimerHandle;
  subscriptions: Set<string>;
  // Last frame or WebSocket pong from this master (ms). A master silent for too long is dropped (sweepControllers).
  lastSeen: number;
}

interface PendingRead {
  resolve(value: number[]): void;
  reject(error: Error): void;
  timer: TimerHandle;
  device: Device;
  feature: number;
  input: string;
}

export interface Room {
  channelId: string;
  links: Map<string, Link>;
  controllers: Set<Controller>;
  devices: Map<string, Device>;
  indexes: Map<string, number>;
  pending: Map<number, PendingRead>;
  photos: Map<string, PhotoRequest>;
  // Task proposals and delivered tasks, by task id (hub only, see hub-task.m.ts).
  tasks: Map<string, HubTask>;
  // The running vote on whom to punish, at most one per hub (see hub-punish-vote.m.ts).
  punishVote: PunishVote | null;
  nextReq: number;
  // Current output levels, keyed "<device index>:<feature>:<output>", shared with every master (levelViews).
  levels: Map<string, number>;
}

const rooms = new Map<string, Room>();

// Device indexes outlive an idle room, so a device keeps its index until its channel is deleted.
const stableIndexes = new Map<string, Map<string, number>>();

const indexesFor = (channelId: string) => {
  const existing = stableIndexes.get(channelId);
  if (existing) return existing;
  const created = new Map<string, number>();
  stableIndexes.set(channelId, created);
  return created;
};

export const room = (channelId: string): Room => {
  const existing = rooms.get(channelId);
  if (existing) return existing;
  const created: Room = {
    channelId,
    links: new Map(),
    controllers: new Set(),
    devices: new Map(),
    indexes: indexesFor(channelId),
    pending: new Map(),
    photos: new Map(),
    tasks: new Map(),
    punishVote: null,
    nextReq: 1,
    levels: new Map(),
  };
  rooms.set(channelId, created);
  return created;
};

export const getRoom = (channelId: string) => rooms.get(channelId);

export const allRooms = () => [...rooms.values()];

export const dropEmptyRoom = (channelId: string, expected: Room) => {
  if (
    rooms.get(channelId) === expected &&
    expected.links.size === 0 &&
    expected.controllers.size === 0
  ) {
    rooms.delete(channelId);
  }
};

export const deleteRoom = (channelId: string) => {
  const roomState = rooms.get(channelId);
  if (roomState) {
    for (const link of roomState.links.values()) {
      clearTimeout(link.timer);
      link.punishment?.cancel();
    }
    for (const request of roomState.photos.values()) {
      clearTimeout(request.timer);
      request.cancelAnswer?.();
    }
    for (const controller of roomState.controllers) clearTimeout(controller.timer);
    for (const pending of roomState.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Device disconnected"));
    }
    roomState.pending.clear();
    roomState.devices.clear();
    roomState.photos.clear();
    for (const task of roomState.tasks.values()) {
      clearTimeout(task.timer);
      task.photo = null;
    }
    roomState.tasks.clear();
    clearTimeout(roomState.punishVote?.timer);
    roomState.punishVote = null;
    for (const controller of roomState.controllers) controller.subscriptions.clear();
  }
  rooms.delete(channelId);
  stableIndexes.delete(channelId);
};

export const send = (socket: Socket, message: unknown) => {
  socket.send(JSON.stringify(message));
};

export const readyControllers = (roomState: Room) => [...roomState.controllers].filter(controller => controller.ready);

export const broadcastControllers = (roomState: Room, message: unknown) => {
  for (const controller of roomState.controllers) if (controller.ready) send(controller.socket, message);
};

export const isBridgeLink = (link: Link): link is BridgeLink => link.bridgeId !== null;

export const linkKeyOf = (link: Link) => link.bridgeId ?? "";

// The slave link of a single (direct) channel, if any. A new connection is attached before its hello decides whether it
// resumes or replaces the current slave, so a handshaken link wins over one still in its handshake.
export const singleLink = (roomState: Room): Link | undefined => {
  const links = [...roomState.links.values()].filter(link => link.single);
  return links.find(link => link.ready) ?? links[0];
};

export const isLinkOpen = (roomState: Room, link: Link) => roomState.links.get(linkKeyOf(link)) === link;

export const linkForSocket = (roomState: Room, socket: Socket) =>
  [...roomState.links.values()].find(link => link.socket === socket);

export const findBridge = (roomState: Room, bridgeId: string): BridgeLink | undefined => {
  const link = roomState.links.get(bridgeId);
  return link && isBridgeLink(link) ? link : undefined;
};

export const readyLinks = (roomState: Room) => [...roomState.links.values()].filter(link => link.ready);

export const readyBridges = (roomState: Room): BridgeLink[] =>
  readyLinks(roomState).filter((link): link is BridgeLink => isBridgeLink(link));

export const devicesOf = (roomState: Room, link: Link) =>
  [...roomState.devices.values()].filter(device => device.link === link);

export const deviceKeyFor = (link: Link, deviceId: string) =>
  link.bridgeId === null || link.single ? deviceId : `${link.bridgeId}/${deviceId}`;

export const deviceFor = (roomState: Room, link: Link, deviceId: string) =>
  roomState.devices.get(deviceKeyFor(link, deviceId));

export const displayName = (link: Link, localName: string) =>
  link.bridgeId === null || link.single ? localName : `${link.name} · ${localName}`;

// A punished bridge ignores controller commands. Only the punishment itself and the link closing end it.
export const isPunished = (link: Link) => (link.punishment?.until() ?? 0) > 0;

export const deviceSend = (link: Link, message: unknown) => {
  if (!link.ready) throw new Error("Device link is not connected");
  send(link.socket, message);
};

export const getDevice = (roomState: Room, index: number) => {
  const device = [...roomState.devices.values()].find(candidate => candidate.index === index);
  if (!device) throw new Error("Device not found");
  return device;
};

export const validateOutput = (
  roomState: Room,
  index: number,
  feature: number,
  output: string,
  value: number,
  duration?: number,
) => {
  const device = getDevice(roomState, index);
  const limits = device.features.find(candidate => candidate.index === feature)?.output?.[output];
  if (!limits || !Number.isInteger(value) || value < limits.value[0] || value > limits.value[1]) {
    throw new Error("Invalid output or value");
  }
  if (output === "hw_position_with_duration") {
    const minDuration = limits.duration?.[0] ?? 0;
    const maxDuration = limits.duration?.[1] ?? 0xffffffff;
    if (!isInteger(duration) || duration < minDuration || duration > maxDuration) {
      throw new Error("Invalid duration");
    }
  }
  if (!device.link.ready) throw new Error("Device link is not connected");
  return device;
};

// Sends without the punishment check. Used by punishment bursts and by sendOutput after its check.
export const sendDeviceOutput = (
  device: Device,
  feature: number,
  output: string,
  value: number,
  duration?: number,
) => {
  deviceSend(device.link, {
    type: "output",
    id: device.id,
    feature,
    output,
    value,
    ...(duration === undefined ? {} : { duration }),
  });
};

export const sendOutput = (
  roomState: Room,
  index: number,
  feature: number,
  output: string,
  value: number,
  duration?: number,
) => {
  const device = validateOutput(roomState, index, feature, output, value, duration);
  if (isPunished(device.link)) return;
  sendDeviceOutput(device, feature, output, value, duration);
  // Every master sees the level, whoever set it.
  roomState.levels.set(`${device.index}:${feature}:${output}`, value);
  broadcastControllers(roomState, { type: "level", index: device.index, feature, output, value });
};

// The current output levels, as masters get them in the welcome and the `levels` frame.
export const levelViews = (roomState: Room) =>
  [...roomState.levels].map(([key, value]) => {
    const [index, feature, output] = key.split(":");
    return { index: Number(index), feature: Number(feature), output, value };
  });

// Forgets the levels of one device (by index), or of all devices.
const clearLevels = (roomState: Room, index?: number) => {
  for (const key of [...roomState.levels.keys()]) {
    if (index === undefined || key.startsWith(`${index}:`)) roomState.levels.delete(key);
  }
};

// Stops one device, or every ready link that is not being punished. Masters get the remaining levels.
export const stopAll = (roomState: Room, device?: Device) => {
  for (const link of roomState.links.values()) {
    if (!link.ready || isPunished(link)) continue;
    if (device !== undefined && device.link !== link) continue;
    send(link.socket, { type: "stop", ...(device === undefined ? {} : { id: device.id }) });
    for (const stopped of roomState.devices.values()) {
      if (stopped.link === link && (device === undefined || stopped === device)) clearLevels(roomState, stopped.index);
    }
  }
  broadcastControllers(roomState, { type: "levels", levels: levelViews(roomState) });
};

// Forgets a device's state: its index stays reserved, but reads, subscriptions and the entry go.
export const removeDevice = (roomState: Room, device: Device) => {
  roomState.devices.delete(device.key);
  clearLevels(roomState, device.index);
  for (const [requestId, pending] of roomState.pending) {
    if (pending.device !== device) continue;
    clearTimeout(pending.timer);
    roomState.pending.delete(requestId);
    pending.reject(new Error("Device removed"));
  }
  for (const controller of roomState.controllers) {
    for (const key of controller.subscriptions) {
      if (parseSubscriptionKey(key)[0] === device.key) controller.subscriptions.delete(key);
    }
  }
};

export const readInput = (roomState: Room, device: Device, feature: number, input: string): Promise<number[]> =>
  new Promise((resolve, reject) => {
    const requestId = roomState.nextReq++;
    const timer = setTimeout(() => {
      roomState.pending.delete(requestId);
      reject(new Error("Input read timeout"));
    }, READ_TIMEOUT_MS);
    roomState.pending.set(requestId, { resolve, reject, timer, device, feature, input });
    try {
      deviceSend(device.link, { type: "input.read", req: requestId, id: device.id, feature, input });
    } catch (error) {
      clearTimeout(timer);
      roomState.pending.delete(requestId);
      reject(error);
    }
  });

// A reading is valid when it has one integer per configured input range, each within that range.
export const isReadingValue = (value: unknown, limits: [number, number][]): value is number[] =>
  Array.isArray(value) &&
  value.length === limits.length &&
  value.every((item, index) => isInteger(item) && item >= limits[index][0] && item <= limits[index][1]);

export const finishInput = (roomState: Room, link: Link, message: Record<string, unknown>) => {
  const requestId = message.req;
  if (typeof requestId !== "number") return;
  const pending = roomState.pending.get(requestId);
  if (!pending || pending.device.link !== link || pending.device.id !== message.id) return;

  const limits = pending.device.features.find(candidate => candidate.index === pending.feature)?.input?.[pending.input]
    ?.value;
  const isMismatchedReading =
    pending.feature !== message.feature ||
    pending.input !== message.input ||
    !limits ||
    !isReadingValue(message.value, limits);
  if (message.type === "input.reading" && isMismatchedReading) return;

  clearTimeout(pending.timer);
  roomState.pending.delete(requestId);
  if (message.type === "input.error") {
    pending.reject(new Error(String(message.message ?? "Input error")));
  } else {
    // Only reached for input.reading (validated above) or other types that the endpoint never forwards here.
    pending.resolve(message.value as number[]);
  }
};

export const subscriptionKey = (deviceKey: string, feature: number, input: string) =>
  JSON.stringify([deviceKey, feature, input]);

export const parseSubscriptionKey = (key: string) => JSON.parse(key) as [string, number, string];

export const unsubscribeDevice = (roomState: Room, key: string) => {
  const [deviceKey, feature, input] = parseSubscriptionKey(key);
  const device = roomState.devices.get(deviceKey);
  if (device?.link.ready) send(device.link.socket, { type: "input.unsubscribe", id: device.id, feature, input });
};
