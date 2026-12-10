import { createHash } from "node:crypto";
import { isInteger, isRecord } from "@misc/guards";
import { channels } from "@model/channel.m";
import { configVersion } from "@model/config.m";
import {
  allRooms,
  broadcastControllers,
  deviceFor,
  deviceSend,
  dropEmptyRoom,
  levelViews,
  getRoom,
  isPunished,
  isReadingValue,
  readInput,
  readyLinks,
  room,
  send,
  sendOutput,
  stopAll,
  subscriptionKey,
  unsubscribeDevice,
  validateOutput,
  type Controller,
  type Device,
  type Link,
  type Room,
  type Socket,
} from "@model/hub.m";
import { bridgeViews, channelNameFor } from "@model/hub-view.m";
import {
  castVote,
  DEFAULT_PHOTO_TIMEOUT_SECONDS,
  photoBallots,
  recheckPhotoVotes,
  requestPhoto,
  sendOpenPhotos,
} from "@model/hub-photo.m";
import { lockBallots, lockControllerMessage, recheckLockVotes } from "@model/hub-lock.m";
import { punishBallots, punishVoteControllerLeft, punishVoteMessage, sendPunishVote } from "@model/hub-punish-vote.m";
import {
  castTaskVote,
  taskBallots,
  DEFAULT_TASK_PUNISH_SECONDS,
  isTask,
  MAX_TASK_DURATION_SECONDS,
  MAX_TASK_TEXT_LENGTH,
  parseTaskText,
  proposeTask,
  recheckTaskVotes,
  taskViews,
} from "@model/hub-task.m";

// Hummingbird controller protocol v1: the controller side of a channel. Wire format in docs/PROTOCOL.md.
// Values are integers in the device config's ranges, the same ones the server sends to the end device.

const PROTOCOL_VERSION = 1;
const HANDSHAKE_TIMEOUT_MS = 10000;
const MAX_AGENT_LENGTH = 128;
const MAX_INPUT_LENGTH = 128;
// Optional secret in `hello` that keeps a master's id across reconnects (see masterIdFor).
const SESSION_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
// The server pings every master at this interval (WebSocket ping; browsers answer it even in background tabs) and
// drops one that has sent nothing, not even a pong, for CONTROLLER_DEAD_MS: a half-open socket after a network change
// would otherwise count as a connected master (votes wait for it) until the 120 s idle timeout.
export const CONTROLLER_PING_MS = 10_000;
export const CONTROLLER_DEAD_MS = 30_000;
// Close code for a master connection superseded by a newer one with the same session.
const CLOSE_REPLACED = 4000;

type ErrorCode = "bad_message" | "not_found" | "unavailable" | "unsupported" | "punished";

class ControlError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
  }
}

const fail = (code: ErrorCode, message: string): never => {
  throw new ControlError(code, message);
};

// What controllers see of a device. `bridge` is the hub bridge id, or null on a direct channel.
export const deviceView = (device: Device) => ({
  index: device.index,
  name: device.name,
  bridge: device.link.bridgeId,
  ...(device.battery !== undefined ? { battery: device.battery } : {}),
  features: device.features,
});

const deviceViews = (roomState: Room) =>
  [...roomState.devices.values()].sort((a, b) => a.index - b.index).map(deviceView);

// Sends the full device list to every controller. Called on every add, remove or rename.
export const publishDevices = (roomState: Room) => {
  if (roomState.controllers.size === 0) return;
  broadcastControllers(roomState, { type: "devices", devices: deviceViews(roomState) });
};

export const scanningFinished = (roomState: Room) => {
  broadcastControllers(roomState, { type: "scan.finished" });
};

// A subscription push from the end device, forwarded to the controllers that subscribed.
export const publishInput = (roomState: Room, link: Link, message: Record<string, unknown>) => {
  const { id, feature, input, value } = message;
  if (typeof id !== "string" || !isInteger(feature) || typeof input !== "string") return;

  const device = deviceFor(roomState, link, id);
  const limits = device?.features.find(candidate => candidate.index === feature)?.input?.[input]?.value;
  if (!device || !limits || !isReadingValue(value, limits)) return;

  const key = subscriptionKey(device.key, feature, input);
  for (const controller of roomState.controllers) {
    if (!controller.ready || !controller.subscriptions.has(key)) continue;
    send(controller.socket, { type: "input.reading", index: device.index, feature, input, value });
  }
};

const isSubscribedByAny = (roomState: Room, key: string) =>
  [...roomState.controllers].some(controller => controller.subscriptions.has(key));

const unsubscribeAll = (roomState: Room, controller: Controller) => {
  const keys = [...controller.subscriptions];
  controller.subscriptions.clear();
  for (const key of keys) if (!isSubscribedByAny(roomState, key)) unsubscribeDevice(roomState, key);
};

const findDevice = (roomState: Room, index: unknown): Device => {
  if (!isInteger(index)) fail("bad_message", "index must be an integer");
  const device = [...roomState.devices.values()].find(candidate => candidate.index === index);
  return device ?? fail("not_found", "Device not found");
};

const requireLink = (device: Device) => {
  if (!device.link.ready) fail("unavailable", "Device link is not connected");
};

// A punished slave's toys belong to the punishment until it ends: masters cannot set or stop them.
const requireNotPunished = (device: Device) => {
  if (isPunished(device.link)) fail("punished", "This slave is being punished");
};

const handleOutput = (roomState: Room, message: Record<string, unknown>) => {
  const device = findDevice(roomState, message.index);
  const { feature, output, value, duration } = message;
  if (!isInteger(feature) || typeof output !== "string") fail("bad_message", "feature and output are required");
  const limits = device.features.find(candidate => candidate.index === feature)?.output?.[output as string];
  if (!limits) fail("not_found", "Feature has no such output");
  if (duration !== undefined && output !== "hw_position_with_duration") {
    fail("bad_message", "duration is only valid for hw_position_with_duration");
  }
  requireLink(device);
  requireNotPunished(device);
  try {
    validateOutput(roomState, device.index, feature as number, output as string, value as number, duration as number);
  } catch (error) {
    fail("bad_message", error instanceof Error ? error.message : String(error));
  }
  sendOutput(roomState, device.index, feature as number, output as string, value as number, duration as number);
};

const handleStop = (roomState: Room, message: Record<string, unknown>) => {
  const device = message.index === undefined ? undefined : findDevice(roomState, message.index);
  // Stopping everything skips punished slaves; stopping one of their toys is refused.
  if (device) requireNotPunished(device);
  stopAll(roomState, device);
};

// Finds a sensor that supports `command` ("Read" or "Subscribe").
const findInput = (roomState: Room, message: Record<string, unknown>, command: string) => {
  const device = findDevice(roomState, message.index);
  const { feature, input } = message;
  if (!isInteger(feature) || typeof input !== "string" || input.length > MAX_INPUT_LENGTH) {
    fail("bad_message", "feature and input are required");
  }
  const sensor = device.features.find(candidate => candidate.index === feature)?.input?.[input as string];
  if (!sensor?.command.includes(command)) fail("not_found", `Feature has no ${command.toLowerCase()}able input`);
  requireLink(device);
  return { device, feature: feature as number, input: input as string };
};

const handleRead = async (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  const req = message.req;
  if (!isInteger(req)) fail("bad_message", "req must be an integer");
  const { device, feature, input } = findInput(roomState, message, "Read");
  try {
    const value = await readInput(roomState, device, feature, input);
    send(controller.socket, { type: "input.reading", req, index: device.index, feature, input, value });
  } catch (error) {
    send(controller.socket, { type: "input.error", req, message: error instanceof Error ? error.message : String(error) });
  }
};

const handleSubscribe = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  const { device, feature, input } = findInput(roomState, message, "Subscribe");
  const key = subscriptionKey(device.key, feature, input);
  if (message.type === "input.subscribe") {
    if (!isSubscribedByAny(roomState, key)) {
      deviceSend(device.link, { type: "input.subscribe", id: device.id, feature, input });
    }
    controller.subscriptions.add(key);
  } else if (controller.subscriptions.delete(key) && !isSubscribedByAny(roomState, key)) {
    unsubscribeDevice(roomState, key);
  }
};

const handleScan = (roomState: Room, message: Record<string, unknown>) => {
  const links = readyLinks(roomState);
  for (const link of links) deviceSend(link, { type: message.type });
  if (message.type === "scan.start" && links.length === 0) scanningFinished(roomState);
};

const isHub = (roomState: Room) => channels.get(roomState.channelId)?.kind === "hub";

const handlePhotoRequest = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  if (typeof message.bridge !== "string") fail("bad_message", "bridge must be a string");
  const seconds = message.seconds;
  if (!isInteger(seconds) || seconds < 1) fail("bad_message", "seconds must be an integer of at least 1");
  const timeout = message.timeout ?? DEFAULT_PHOTO_TIMEOUT_SECONDS;
  if (!isInteger(timeout) || timeout < 1) fail("bad_message", "timeout must be an integer of at least 1");
  requestPhoto(roomState, controller, message.bridge as string, seconds as number, timeout as number);
};

const handleVote = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  if (typeof message.request !== "string") fail("bad_message", "request must be a string");
  if (typeof message.approve !== "boolean") fail("bad_message", "approve must be a boolean");
  // Task proposals share the vote frame; their ids never collide with photo request ids in practice (random 8 bytes).
  if (isTask(roomState, message.request as string)) {
    castTaskVote(roomState, controller, message.request as string, message.approve as boolean);
    return;
  }
  castVote(roomState, controller, message.request as string, message.approve as boolean);
};

const handleTaskPropose = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  if (typeof message.bridge !== "string") fail("bad_message", "bridge must be a string");
  const text = parseTaskText(message.text);
  if (text === null) fail("bad_message", `text must be 1–${MAX_TASK_TEXT_LENGTH} characters`);
  const duration = message.duration ?? null;
  if (duration !== null && (!isInteger(duration) || duration < 1 || duration > MAX_TASK_DURATION_SECONDS)) {
    fail("bad_message", `duration must be an integer from 1 to ${MAX_TASK_DURATION_SECONDS}`);
  }
  // Punishment if the proof photo is rejected; like photo `seconds`, at least 1 and no upper limit.
  const punish = message.punish ?? DEFAULT_TASK_PUNISH_SECONDS;
  if (!isInteger(punish) || punish < 1) fail("bad_message", "punish must be an integer of at least 1");
  proposeTask(roomState, controller, message.bridge as string, text as string, duration as number | null, punish as number);
};

// This master's own ballots in every open vote, as the server counted them. Sent after the welcome and after each of
// its accepted ballots, so the app shows what the server has (a ballot lost with a dead socket shows as not cast).
export const ballotsFor = (roomState: Room, controllerId: string) => ({
  type: "ballots",
  photos: photoBallots(roomState, controllerId),
  ...taskBallots(roomState, controllerId),
  locks: lockBallots(roomState, controllerId),
  punish: punishBallots(roomState, controllerId),
});

// `ballot`: the sequence number of the frame that triggered it, when the app numbered its ballot frames. Its optimistic
// ballots with a higher number were not processed yet and stay shown on top of this snapshot.
const sendBallots = (roomState: Room, controller: Controller, ballot?: number) =>
  send(controller.socket, { ...ballotsFor(roomState, controller.id), ...(ballot === undefined ? {} : { ballot }) });

// Frames that cast or replace a ballot (a proposal casts the proposer's approval).
const BALLOT_TYPES = new Set(["vote", "task.propose", "lock.vote", "punish.vote"]);

const handleMessage = async (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  switch (message.type) {
    case "ping":
      // `now` lets the app correct its countdowns for clock differences (server time, ms).
      send(controller.socket, { type: "pong", now: Date.now() });
      return;
    case "pong":
    case "error":
      return;
    case "output":
      handleOutput(roomState, message);
      return;
    case "stop":
      handleStop(roomState, message);
      return;
    case "input.read":
      await handleRead(roomState, controller, message);
      return;
    case "input.subscribe":
    case "input.unsubscribe":
      handleSubscribe(roomState, controller, message);
      return;
    case "scan.start":
    case "scan.stop":
      handleScan(roomState, message);
      return;
    case "photo.request":
    case "vote":
      if (message.type === "photo.request") handlePhotoRequest(roomState, controller, message);
      else handleVote(roomState, controller, message);
      return;
    case "task.propose":
      handleTaskPropose(roomState, controller, message);
      return;
    case "lock.vote":
    case "lock.unlock":
    case "lock.config":
      lockControllerMessage(roomState, controller, message);
      return;
    case "punish.vote.start":
    case "punish.vote":
      punishVoteMessage(roomState, controller, message);
      return;
    default:
      fail("bad_message", "Unknown message type");
  }
};

const handleHello = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  const { agent, session } = message;
  if (
    message.type !== "hello" ||
    message.v !== PROTOCOL_VERSION ||
    typeof agent !== "string" ||
    agent.length > MAX_AGENT_LENGTH ||
    (session !== undefined && (typeof session !== "string" || !SESSION_PATTERN.test(session)))
  ) {
    controller.socket.close(4003, "invalid handshake");
    return;
  }
  clearTimeout(controller.timer);
  controller.timer = undefined;
  controller.agent = agent;
  if (typeof session === "string") {
    controller.id = masterIdFor(roomState.channelId, session);
    replaceSameMaster(roomState, controller);
  }
  controller.ready = true;
  const hub = isHub(roomState);
  const channel = channels.get(roomState.channelId);
  send(controller.socket, {
    type: "welcome",
    v: PROTOCOL_VERSION,
    kind: hub ? "hub" : "direct",
    controller: controller.id,
    // Server time (ms), so the app can correct its countdowns for clock differences.
    now: Date.now(),
    config: configVersion,
    devices: deviceViews(roomState),
    // Current output levels, so every master's sliders show the same state (then `level` / `levels` frames).
    levels: levelViews(roomState),
    // A hub's dashboard name, or a single channel's slave's profile name; apps use it as the server's display name.
    name: channel ? channelNameFor(channel) : "",
    // A hub's description (dashboard). A single (direct) channel is a hub limited to one slave, without a description.
    ...(hub ? { description: channel?.description ?? "" } : {}),
    // The slaves with a complete profile: any number on a hub, at most one on a single channel.
    bridges: bridgeViews(roomState),
  });
  // The task list follows the welcome as its own frame, so the welcome parsers stay unchanged.
  send(controller.socket, { type: "tasks", tasks: taskViews(roomState) });
  // A running punishment vote, so late joiners can still vote.
  sendPunishVote(roomState, controller);
  // Open photo requests and their votes, so a master who (re)connects mid-request can still vote.
  sendOpenPhotos(roomState, controller);
  // Ballots this master already cast (under the same session before a reconnect).
  sendBallots(roomState, controller);
};

// A master's public id, derived from its secret session and the channel: stable across reconnects, the same session on
// another channel gives an unrelated id, and the id other masters see cannot be turned back into the session.
export const masterIdFor = (channelId: string, session: string) =>
  createHash("sha256").update(`${channelId}\n${session}`).digest("hex").slice(0, 32);

// Removes the room's other connection with this master's id: usually the half-open socket the app gave up on before
// reconnecting. Its ballots carry over, since they are keyed by the id. No vote recheck: the master is still present.
const replaceSameMaster = (roomState: Room, controller: Controller) => {
  for (const other of [...roomState.controllers]) {
    if (other === controller || other.id !== controller.id) continue;
    clearTimeout(other.timer);
    roomState.controllers.delete(other);
    unsubscribeAll(roomState, other);
    other.socket.close(CLOSE_REPLACED, "replaced");
  }
};

const controllerFor = (roomState: Room, socket: Socket) =>
  [...roomState.controllers].find(candidate => candidate.socket === socket);

export const openController = (channelId: string, socket: Socket) => {
  const roomState = room(channelId);
  const controller: Controller = {
    socket,
    id: crypto.randomUUID(),
    agent: "",
    connectedAt: Date.now(),
    ready: false,
    subscriptions: new Set(),
    lastSeen: Date.now(),
  };
  controller.timer = setTimeout(() => {
    if (!controller.ready && roomState.controllers.has(controller)) socket.close(4001, "handshake timeout");
  }, HANDSHAKE_TIMEOUT_MS);
  roomState.controllers.add(controller);
};

export const closeController = (channelId: string, socket: Socket) => {
  const roomState = getRoom(channelId);
  if (!roomState) return;
  const controller = controllerFor(roomState, socket);
  if (!controller) return;

  clearTimeout(controller.timer);
  roomState.controllers.delete(controller);
  unsubscribeAll(roomState, controller);
  if (roomState.controllers.size === 0) stopAll(roomState);
  punishVoteControllerLeft(roomState);
  // Yes/no votes resolve early once every connected master has voted; one fewer master may complete that.
  recheckPhotoVotes(roomState);
  recheckTaskVotes(roomState);
  recheckLockVotes(roomState);
  dropEmptyRoom(channelId, roomState);
};

// A WebSocket pong from a master: it is still there, even if its app is in the background and sends nothing itself.
export const controllerPong = (channelId: string, socket: Socket) => {
  const roomState = getRoom(channelId);
  const controller = roomState && controllerFor(roomState, socket);
  if (controller) controller.lastSeen = Date.now();
};

// Runs every CONTROLLER_PING_MS: drops masters silent for CONTROLLER_DEAD_MS at once (so votes stop waiting for them
// and the others resolve), and pings the rest. Returns how many were dropped.
export const sweepControllers = (now = Date.now()) => {
  let dropped = 0;
  for (const roomState of allRooms()) {
    for (const controller of [...roomState.controllers]) {
      if (now - controller.lastSeen < CONTROLLER_DEAD_MS) {
        controller.socket.ping?.();
        continue;
      }
      dropped++;
      // The close event of a dead socket may come much later; forget the master now. Its later close finds nothing.
      closeController(roomState.channelId, controller.socket);
      if (controller.socket.terminate) controller.socket.terminate();
      else controller.socket.close(1001, "timeout");
    }
  }
  return dropped;
};

export const controllerMessage = async (channelId: string, socket: Socket, raw: unknown) => {
  const roomState = getRoom(channelId);
  const controller = roomState && controllerFor(roomState, socket);
  if (!roomState || !controller) return;
  controller.lastSeen = Date.now();

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      socket.close(4003, "invalid JSON");
      return;
    }
  }
  if (!isRecord(parsed) || typeof parsed.type !== "string") {
    socket.close(4003, "invalid message");
    return;
  }

  if (!controller.ready) {
    handleHello(roomState, controller, parsed);
    return;
  }

  try {
    await handleMessage(roomState, controller, parsed);
    if (BALLOT_TYPES.has(parsed.type)) sendBallots(roomState, controller, isInteger(parsed.ballot) ? parsed.ballot : undefined);
  } catch (error) {
    const code = error instanceof ControlError ? error.code : "bad_message";
    send(socket, {
      type: "error",
      code,
      message: error instanceof Error ? error.message : String(error),
      ref: parsed.type,
      ...(isInteger(parsed.req) ? { req: parsed.req } : {}),
      // A refused ballot frame: its optimistic ballot is void.
      ...(isInteger(parsed.ballot) ? { ballot: parsed.ballot } : {}),
    });
  }
};
