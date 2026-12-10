import { env } from "@misc/env";
import { isInteger, isRecord } from "@misc/guards";
import type { Channel } from "@model/channel.m";
import { channels } from "@model/channel.m";
import { configVersion, resolveDevice, type Feature } from "@model/config.m";
import { outputTypes } from "@schema/api.s";
import {
  broadcastControllers,
  deviceFor,
  deviceKeyFor,
  devicesOf,
  displayName,
  dropEmptyRoom,
  finishInput,
  getRoom,
  isBridgeLink,
  linkForSocket,
  removeDevice,
  room,
  send,
  stopAll,
  type Device,
  type Link,
  type Room,
  type Socket,
} from "@model/hub.m";
import { attachLink, releaseLink } from "@model/link.m";
import { publishDevices, publishInput, scanningFinished } from "@model/control.m";
import { bridgeJoined, renameBridge } from "@model/hub-bridge.m";
import { parseBridgeDescription, parseBridgeName } from "@model/hub-name.m";
import { rejectPhoto } from "@model/hub-photo.m";
import { greetSlave, lockBridgeMessage, rememberSlave } from "@model/hub-lock.m";
import { acknowledgeTask } from "@model/hub-task.m";
import { publishBridge } from "@model/hub-view.m";
import { bridgeHttpId } from "@model/bridge-access.m";
import { resumableLink, resumeLink, suspendLink, takeOver } from "@model/hub-resume.m";

const MAX_DEVICES = 32;
const MAX_FEATURES = 64;
const MAX_STRING_LENGTH = 128;
const validBattery = (value: unknown): value is number | null =>
  value === null || (isInteger(value) && value >= 0 && value <= 100);

const validOutputTypes = new Set<string>(outputTypes);

const isIntegerRange = (value: unknown): value is [number, number] => {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [min, max] = value;
  return isInteger(min) && isInteger(max) && min <= max;
};

const isValidOutput = (type: string, limits: unknown) =>
  validOutputTypes.has(type) &&
  isRecord(limits) &&
  isIntegerRange(limits.value) &&
  (limits.duration === undefined || isIntegerRange(limits.duration));

const isValidInput = (key: string, sensor: unknown) =>
  key.length <= MAX_STRING_LENGTH &&
  isRecord(sensor) &&
  Array.isArray(sensor.command) &&
  sensor.command.length <= 3 &&
  sensor.command.every(command => ["Read", "Subscribe", "Unsubscribe"].includes(String(command))) &&
  Array.isArray(sensor.value) &&
  sensor.value.length <= 64 &&
  sensor.value.every(isIntegerRange);

const isValidFeature = (feature: unknown, seenIndexes: Set<number>): boolean => {
  if (!isRecord(feature)) return false;
  const { index, description, output, input } = feature;
  if (!isInteger(index) || index < 0 || seenIndexes.has(index)) return false;
  if (description !== undefined && (typeof description !== "string" || description.length > MAX_STRING_LENGTH)) {
    return false;
  }
  seenIndexes.add(index);
  if (
    output !== undefined &&
    (!isRecord(output) || !Object.entries(output).every(([type, limits]) => isValidOutput(type, limits)))
  ) {
    return false;
  }
  if (
    input !== undefined &&
    (!isRecord(input) ||
      Object.keys(input).length > 64 ||
      !Object.entries(input).every(([key, sensor]) => isValidInput(key, sensor)))
  ) {
    return false;
  }
  return true;
};

const validFeatures = (features: unknown): features is Feature[] => {
  if (!Array.isArray(features) || features.length > MAX_FEATURES) return false;
  const seenIndexes = new Set<number>();
  return features.every(feature => isValidFeature(feature, seenIndexes));
};

// Device indexes are handed out in order and then remembered per device key.
const indexForDevice = (roomState: Room, deviceKey: string) => {
  const existing = roomState.indexes.get(deviceKey);
  if (existing !== undefined) return existing;
  const created = roomState.indexes.size;
  roomState.indexes.set(deviceKey, created);
  return created;
};

const sendDeviceError = (socket: Socket, ref: unknown, code: string, text: string) => {
  send(socket, { type: "error", code, message: text, ref });
};

const handleHandshake = (roomState: Room, link: Link, message: Record<string, unknown>) => {
  const agent = message.agent;
  if (message.type !== "hello" || message.v !== 1 || typeof agent !== "string" || agent.length > MAX_STRING_LENGTH) {
    link.socket.close(4003, "invalid handshake");
    return;
  }
  clearTimeout(link.timer);
  // A slave coming back within the grace period takes over its previous link (hub-resume.m.ts).
  const target = resumableLink(roomState, link, message);
  if (target) {
    link = takeOver(roomState, link, target, agent);
  } else if (link.single) {
    replacePreviousSlave(roomState, link);
  }
  // A hub bridge may name its slave identity, which carries its chastity lock across reconnects.
  rememberSlave(roomState, link, message.slave);
  link.ready = true;
  link.agent = agent;
  const channel = channels.get(roomState.channelId);
  // Every slave gets its public `bridge` id and private HTTP ID. A hub's slaves get the hub's name and description; the
  // slave of a single channel (a hub limited to one slave) gets `single: true` instead, as it has no group to show.
  // A resumed link keeps both ids.
  send(link.socket, {
    type: "welcome",
    v: 1,
    config: configVersion,
    // Server time (ms); see pong.
    now: Date.now(),
    bridge: link.bridgeId,
    bridgeHttp: bridgeHttpId(link),
    ...(link.single ? { single: true } : { name: channel?.name ?? "", description: channel?.description ?? "" }),
  });
  if (isBridgeLink(link)) {
    greetSlave(roomState, link);
    bridgeJoined(roomState, link);
  }
  if (target) resumeLink(roomState, link);
};

// A single channel holds one slave: a new slave (not resuming) replaces the previous one, open or away. Release it
// before closing its socket: Bun can run the close handler synchronously, and it must not find the old link.
const replacePreviousSlave = (roomState: Room, link: Link) => {
  const previous = [...roomState.links.values()].filter(other => other !== link && other.single && other.ready);
  if (!previous.length) return;
  stopAll(roomState);
  for (const other of previous) {
    const open = other.away === null;
    releaseLink(roomState, other);
    if (open) other.socket.close(4000, "replaced");
  }
};

const handleDeviceAdd = (roomState: Room, link: Link, message: Record<string, unknown>) => {
  // Hubs and direct channels alike: masters only see toys of a slave with a name and a cover.
  if (!link.profileSet || !link.cover) {
    sendDeviceError(link.socket, message.type, "profile_required", "Name and cover required");
    return;
  }
  const { id, protocol, identifier, name, features } = message;
  const socket = link.socket;
  if (
    typeof id !== "string" ||
    !id ||
    id.length > MAX_STRING_LENGTH ||
    typeof protocol !== "string" ||
    !protocol ||
    protocol.length > MAX_STRING_LENGTH ||
    (identifier !== undefined && (typeof identifier !== "string" || identifier.length > MAX_STRING_LENGTH)) ||
    (name !== undefined && (typeof name !== "string" || name.length > MAX_STRING_LENGTH)) ||
    (features !== undefined && !validFeatures(features))
  ) {
    sendDeviceError(socket, message.type, "bad_message", "Invalid device");
    return;
  }

  const resolved = resolveDevice(protocol, identifier, features, name);
  if (!resolved) {
    sendDeviceError(socket, message.type, "unknown_protocol", "Unknown protocol");
    return;
  }
  if (resolved.features.length > MAX_FEATURES) {
    sendDeviceError(socket, message.type, "bad_message", "Too many features");
    return;
  }

  const key = deviceKeyFor(link, id);
  const previous = roomState.devices.get(key);
  if (!previous && devicesOf(roomState, link).length >= MAX_DEVICES) {
    sendDeviceError(socket, message.type, "bad_message", "Too many devices");
    return;
  }
  if (previous) removeDevice(roomState, previous);

  const index = indexForDevice(roomState, key);
  const device: Device = {
    key,
    id,
    link,
    index,
    localName: resolved.name,
    name: displayName(link, resolved.name),
    protocol,
    identifier: identifier ?? null,
    ...(validBattery(message.battery) ? { battery: message.battery } : {}),
    features: resolved.features,
  };
  roomState.devices.set(key, device);
  send(socket, { type: "device.added", id, index, name: resolved.name, features: device.features });
  publishDevices(roomState);
  publishBridge(roomState, link);
};

const handleDeviceRemove = (roomState: Room, link: Link, socket: Socket, message: Record<string, unknown>) => {
  const id = message.id;
  if (typeof id !== "string" || id.length > MAX_STRING_LENGTH) {
    sendDeviceError(socket, message.type, "bad_message", "Invalid device id");
    return;
  }
  const device = deviceFor(roomState, link, id);
  if (!device) return;
  removeDevice(roomState, device);
  publishDevices(roomState);
  publishBridge(roomState, link);
};

// The slave profile (name, optional description) of a hub bridge or a direct channel's slave.
const handleProfile = (roomState: Room, link: Link, socket: Socket, message: Record<string, unknown>) => {
  const name = parseBridgeName(message.name);
  if (name === null) {
    sendDeviceError(socket, message.type, "bad_message", "Name must be 1–32 characters");
    return;
  }
  // Optional: omitted keeps the current description; "" clears it.
  let description: string | undefined;
  if (message.description !== undefined) {
    const parsed = parseBridgeDescription(message.description);
    if (parsed === null) {
      sendDeviceError(socket, message.type, "bad_message", "Description must be at most 200 characters");
      return;
    }
    description = parsed;
  }
  renameBridge(roomState, link, name, description);
};

// task.ack: the bridge acknowledges a task it was given. A task is finished only by uploading its proof photo
// (PUT /bridge/<joinKey>/<bridgeId>/task/<taskId>), so a bare task.done gets an error.
const handleTaskStatus = (roomState: Room, link: Link, socket: Socket, message: Record<string, unknown>) => {
  if (!isBridgeLink(link)) {
    sendDeviceError(socket, message.type, "unsupported", "Tasks need a hub channel");
    return;
  }
  if (typeof message.task !== "string") {
    sendDeviceError(socket, message.type, "bad_message", "task must be a string");
    return;
  }
  if (message.type === "task.done") {
    sendDeviceError(socket, message.type, "bad_message", "A task is finished by uploading a proof photo");
    return;
  }
  if (!acknowledgeTask(roomState, link, message.task)) {
    sendDeviceError(socket, message.type, "bad_message", "No task with that id");
  }
};

const handlePhotoReject = (roomState: Room, link: Link, socket: Socket, message: Record<string, unknown>) => {
  if (!isBridgeLink(link)) {
    sendDeviceError(socket, message.type, "unsupported", "Photo requests need a hub channel");
    return;
  }
  if (typeof message.request !== "string") {
    sendDeviceError(socket, message.type, "bad_message", "request must be a string");
    return;
  }
  // A rejection after the deadline is ignored: the timeout has already counted as a rejection.
  const state = rejectPhoto(roomState, link, message.request);
  if (state === "unknown") sendDeviceError(socket, message.type, "bad_message", "No pending photo request with that id");
};

// A single channel's new connection replaces (or resumes) the previous slave at its hello, not here: until then it
// may still turn out to be the same slave coming back.
export const openDevice = (channel: Channel, socket: Socket) => {
  attachLink(room(channel.id), socket, channel.kind !== "hub");
};

// A handshaken slave's socket closing leaves its link away for the grace period (hub-resume.m.ts); anything else, or
// with the grace period off, removes it at once.
export const closeDevice = (channelId: string, socket: Socket) => {
  const roomState = getRoom(channelId);
  if (!roomState) return;
  const link = linkForSocket(roomState, socket);
  if (!link) return;
  if (link.ready && link.away === null && env.SLAVE_RESUME_GRACE_MS > 0) {
    suspendLink(roomState, link);
    return;
  }
  releaseLink(roomState, link);
  dropEmptyRoom(channelId, roomState);
};

export const deviceMessage = (channelId: string, socket: Socket, raw: unknown) => {
  const roomState = getRoom(channelId);
  const link = roomState && linkForSocket(roomState, socket);
  if (!roomState || !link) return;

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
  const message = parsed;

  if (!link.ready) {
    handleHandshake(roomState, link, message);
    return;
  }

  if (message.type === "ping") {
    // `now`: server time (ms), so the slave's countdowns match the masters'.
    send(socket, { type: "pong", now: Date.now() });
    return;
  }
  if (message.type === "pong" || message.type === "error") return;
  if (message.type === "controller.request") {
    // Device-key holders may invite Masters on both direct and hub channels.
    // Master views expose only public bridge IDs, never Slave HTTP capabilities.
    const channel = channels.get(channelId);
    if (channel) send(socket, { type: "controller", key: channel.controllerKey, app: env.CONTROLLER_APP_URL, origin: env.PUBLIC_URL });
    return;
  }
  if (message.type === "scan.finished") {
    scanningFinished(roomState);
    return;
  }
  if (message.type === "device.add") {
    handleDeviceAdd(roomState, link, message);
    return;
  }
  if (message.type === "device.remove") {
    handleDeviceRemove(roomState, link, socket, message);
    return;
  }
  if (message.type === "device.battery") {
    const device = typeof message.id === "string" ? deviceFor(roomState, link, message.id) : undefined;
    if (device?.link === link && validBattery(message.battery) && device.battery !== message.battery) {
      device.battery = message.battery;
      broadcastControllers(roomState, { type: "device.battery", index: device.index, battery: device.battery });
    }
    return;
  }
  if (message.type === "input.reading" || message.type === "input.error") {
    if (message.req !== undefined) finishInput(roomState, link, message);
    else if (message.type === "input.reading") publishInput(roomState, link, message);
    return;
  }
  if (message.type === "profile") {
    handleProfile(roomState, link, socket, message);
    return;
  }
  if (message.type === "photo.reject") {
    handlePhotoReject(roomState, link, socket, message);
    return;
  }
  // lock.add, lock.remove, lock.open, lock.settings (chastity lock, hub only).
  if (lockBridgeMessage(roomState, link, message)) return;
  if (message.type === "task.ack" || message.type === "task.done") {
    handleTaskStatus(roomState, link, socket, message);
    return;
  }
  sendDeviceError(socket, message.type, "bad_message", "Unknown message type");
};
