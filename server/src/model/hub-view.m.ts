import { channels, type Channel } from "@model/channel.m";
import {
  broadcastControllers,
  devicesOf,
  getRoom,
  isBridgeLink,
  readyBridges,
  send,
  type BridgeLink,
  type Link,
  type Room,
} from "@model/hub.m";
import { bridgeLockFields } from "@model/hub-lock-store.m";

// The controller key is read on every call, because it can rotate while a room lives on.
export const controllerKeyOf = (roomState: Room) => channels.get(roomState.channelId)?.controllerKey ?? "";

export const coverPath = (roomState: Room, bridgeId: string, version: number) =>
  `/control/${controllerKeyOf(roomState)}/cover/${bridgeId}?v=${version}`;

export const photoPath = (roomState: Room, requestId: string) =>
  `/control/${controllerKeyOf(roomState)}/photo/${requestId}`;

export const taskPhotoPath = (roomState: Room, taskId: string) =>
  `/control/${controllerKeyOf(roomState)}/task/${taskId}`;

export const bridgeView = (roomState: Room, link: BridgeLink) => ({
  id: link.bridgeId,
  name: link.name,
  description: link.description,
  cover: link.cover ? coverPath(roomState, link.bridgeId, link.cover.version) : null,
  devices: devicesOf(roomState, link).map(device => ({ index: device.index, name: device.name })),
  punishing: link.punishment?.until() || null,
  // Since when (ms) the slave's connection is gone while it may still resume, else null. Its toys are gone meanwhile.
  away: link.away,
  // A punishment paused while the slave is away: seconds left, continuing on resume; else null.
  punishPaused: link.pausedPunishMs > 0 ? Math.ceil(link.pausedPunishMs / 1000) : null,
  // Chastity lock (or null) and the current lock session's temporary-open request count.
  ...bridgeLockFields(roomState.channelId, link),
});

export const bridgeViews = (roomState: Room) => readyBridges(roomState)
  .filter(link => link.profileSet && link.cover)
  .map(link => bridgeView(roomState, link));

// The name masters see for a channel: a hub's dashboard name; for a single (direct) channel, the name its slave chose
// in its profile ("" while no slave with a complete profile is connected). Single channels have no name of their own.
export const channelNameFor = (channel: Channel) => {
  if (channel.kind !== "direct") return channel.name;
  const roomState = getRoom(channel.id);
  return (roomState && bridgeViews(roomState)[0]?.name) ?? "";
};

// Pushes a bridge's current state to every controller.
export const publishBridge = (roomState: Room, link: Link) => {
  if (!isBridgeLink(link) || !link.ready || roomState.controllers.size === 0) return;
  if (!link.profileSet || !link.cover) {
    broadcastControllers(roomState, { type: "bridge.removed", id: link.bridgeId });
    return;
  }
  broadcastControllers(roomState, { type: "bridge", bridge: bridgeView(roomState, link) });
};

// Pushes a hub's name and description to every ready controller and bridge after either changed. A no-op when the hub
// has no live room. Both share the existing `hub.name` frame: older Slave apps close their link on unknown frame types.
export const publishHubName = (channelId: string, name: string, description: string) => {
  const roomState = getRoom(channelId);
  if (!roomState) return;
  const message = { type: "hub.name", name, description };
  broadcastControllers(roomState, message);
  for (const link of readyBridges(roomState)) send(link.socket, message);
};
