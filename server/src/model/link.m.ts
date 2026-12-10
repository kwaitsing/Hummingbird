import { randomBytes } from "node:crypto";
import {
  devicesOf,
  getRoom,
  isBridgeLink,
  linkKeyOf,
  removeDevice,
  stopAll,
  type BridgeLink,
  type Link,
  type Room,
  type Socket,
} from "@model/hub.m";
import { publishDevices } from "@model/control.m";
import { bridgeLeft } from "@model/hub-bridge.m";
import { createLinkPunishment } from "@model/hub-punish.m";

const HANDSHAKE_TIMEOUT_MS = 10000;
const CHANNEL_CLOSE_REASON = "channel deleted or key rotated";

const newBridgeId = (roomState: Room) => {
  let id = randomBytes(4).toString("hex");
  while (roomState.links.has(id)) id = randomBytes(4).toString("hex");
  return id;
};

// Attaches a new link to the room with a fresh bridge id and a punishment. `single`: the one slave of a single (direct)
// channel, which is a hub limited to one slave.
export const attachLink = (roomState: Room, socket: Socket, single: boolean) => {
  const bridgeId = newBridgeId(roomState);
  const link: Link = {
    socket,
    agent: "",
    connectedAt: Date.now(),
    ready: false,
    timer: undefined,
    bridgeId,
    single,
    name: `Slave ${bridgeId}`,
    description: "",
    profileSet: false,
    cover: null,
    coverVersion: 0,
    pending: null,
    punishment: null,
    away: null,
    pausedPunishMs: 0,
  };
  roomState.links.set(linkKeyOf(link), link);
  link.timer = setTimeout(() => {
    if (roomState.links.get(linkKeyOf(link)) === link && !link.ready) socket.close(4001, "handshake timeout");
  }, HANDSHAKE_TIMEOUT_MS);
  if (isBridgeLink(link)) link.punishment = createLinkPunishment(roomState, link);
  return link;
};

// Removes a link and everything it owned. Callers stop the toys first if they need to. Idempotent.
export const releaseLink = (roomState: Room, link: Link) => {
  const key = linkKeyOf(link);
  if (roomState.links.get(key) !== link) return;
  roomState.links.delete(key);
  clearTimeout(link.timer);
  link.punishment?.cancel();

  const announced = link.ready;
  const removed = devicesOf(roomState, link);
  for (const device of removed) removeDevice(roomState, device);
  if (announced && removed.length) publishDevices(roomState);
  if (isBridgeLink(link)) bridgeLeft(roomState, link, announced);
};

// The dashboard kick: the bridge is released, then its socket closes with 4004.
export const kickLink = (roomState: Room, link: BridgeLink) => {
  releaseLink(roomState, link);
  link.socket.close(4004, "kicked");
};

// Closes sockets for a rotated or deleted channel. Links are released before their sockets close, so their
// timers and punishments end at once, not when the close event arrives.
export const disconnect = (channelId: string, which: "controller" | "device" | "both") => {
  const roomState = getRoom(channelId);
  if (!roomState) return;
  if (which !== "controller") {
    stopAll(roomState);
    for (const link of [...roomState.links.values()]) {
      releaseLink(roomState, link);
      link.socket.close(4002, CHANNEL_CLOSE_REASON);
    }
  }
  if (which !== "device") {
    for (const controller of roomState.controllers) controller.socket.close(4002, CHANNEL_CLOSE_REASON);
  }
};
