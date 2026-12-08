import { broadcastControllers, displayName, devicesOf, type BridgeLink, type Link, type PhotoImage, type Room } from "@model/hub.m";
import { publishDevices } from "@model/control.m";
import { dropPendingPhoto } from "@model/hub-photo.m";
import { dropTasks } from "@model/hub-task.m";
import { dropPunishCandidate } from "@model/hub-punish-vote.m";
import { publishBridge } from "@model/hub-view.m";

// The slave profile of a hub bridge (or a single channel's slave). On a hub, device names carry the bridge name, so a
// rename republishes the device list. `description` is left unchanged when undefined (older bridges send only the name).
export const renameBridge = (roomState: Room, link: Link, name: string, description?: string) => {
  const renamed = link.name !== name;
  link.name = name;
  if (description !== undefined) link.description = description;
  link.profileSet = true;
  const devices = devicesOf(roomState, link);
  if (renamed) for (const device of devices) device.name = displayName(link, device.localName);
  if (renamed && devices.length && !link.single) publishDevices(roomState);
  publishBridge(roomState, link);
};

export const setBridgeCover = (roomState: Room, link: Link, image: PhotoImage) => {
  link.coverVersion += 1;
  link.cover = { bytes: image.bytes, type: image.type, version: link.coverVersion };
  publishBridge(roomState, link);
};

export const clearBridgeCover = (roomState: Room, link: Link) => {
  if (!link.cover) return;
  link.cover = null;
  publishBridge(roomState, link);
};

export const bridgeJoined = (roomState: Room, link: BridgeLink) => {
  publishBridge(roomState, link);
};

// Called after the link has left the room. announced is false when the bridge never finished its handshake.
export const bridgeLeft = (roomState: Room, link: BridgeLink, announced: boolean) => {
  dropPendingPhoto(roomState, link);
  dropTasks(roomState, link);
  dropPunishCandidate(roomState, link.bridgeId);
  if (announced) broadcastControllers(roomState, { type: "bridge.removed", id: link.bridgeId });
};
