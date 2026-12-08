import { env } from "@misc/env";
import { channels, type Channel, type RoomKind } from "@model/channel.m";
import { deleteRoom, getRoom, readyBridges, readyControllers } from "@model/hub.m";
import { disconnect } from "@model/link.m";
import { deleteChannelLocks } from "@model/hub-lock.m";
import { bridgeViews, channelNameFor } from "@model/hub-view.m";

// Temporary rooms of index channels (docs/INDEX.md). An index is a lobby with one shared key: whoever holds it lists
// the rooms the index shows and creates new ones, either a hub or a direct channel, listed or private. Rooms live in
// memory only and are deleted once nobody (master or slave) has been connected for INDEX_ROOM_GRACE_MS.

const MAX_ROOM_NAME_LENGTH = 64;
// Control characters, including line breaks: a room name is one line.
const CONTROL = /[\u0000-\u001F\u007F]/;

// A room name is 1–64 code points after trimming, without control characters. Returns null for anything else.
export const parseRoomName = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const name = value.trim();
  const length = Array.from(name).length;
  return length >= 1 && length <= MAX_ROOM_NAME_LENGTH && !CONTROL.test(name) ? name : null;
};

// When each temporary room was last seen with a connection (or created). Keyed by channel id.
const lastActive = new Map<string, number>();

const isOccupied = (channelId: string) => {
  const roomState = getRoom(channelId);
  return roomState !== undefined && (roomState.links.size > 0 || roomState.controllers.size > 0);
};

// Ready connections only: a socket still in its handshake is not counted, though it keeps the room alive.
const occupancy = (channel: Channel) => {
  const roomState = getRoom(channel.id);
  if (!roomState) return { masters: 0, slaves: 0 };
  return {
    masters: readyControllers(roomState).length,
    slaves: readyBridges(roomState).length,
  };
};

// Since when a room has had no connection (ms), or null while someone is connected.
export const emptySince = (channel: Channel) =>
  isOccupied(channel.id) ? null : (lastActive.get(channel.id) ?? channel.createdAt);

// The profiles of a room's slaves that masters can see (name and cover set): every announced bridge of a group room,
// or the slave of a single channel. Cover paths are the masters' own image routes; the listing carries the room keys.
const slaveProfiles = (channel: Channel) => {
  const roomState = getRoom(channel.id);
  return roomState ? bridgeViews(roomState).map(({ name, description, cover }) => ({ name, description, cover })) : [];
};

// A room as an index shows it. A single channel's name is its slave's profile name ("" while it has none).
// The device key of a single channel goes only to whoever created it (the createRoom reply): the listing leaves it
// out, so other index visitors, masters included, cannot join as its slave or replace the one who is there.
// A group room's device key is its open join key and stays in the listing.
export const roomView = (channel: Channel, withDeviceKey: boolean) => ({
  id: channel.id,
  name: channelNameFor(channel),
  description: channel.description,
  kind: channel.kind,
  listed: channel.listed ?? true,
  controllerKey: channel.controllerKey,
  ...(withDeviceKey ? { deviceKey: channel.deviceKey } : {}),
  ...occupancy(channel),
  profiles: slaveProfiles(channel),
  createdAt: channel.createdAt,
  emptySince: emptySince(channel),
});

export const indexView = (index: Channel) => ({
  name: index.name,
  description: index.description,
  rooms: channels
    .temporary(index.id)
    .filter(room => room.listed)
    .map(room => roomView(room, room.kind !== "direct")),
});

export const createRoom = (index: Channel, name: string, kind: RoomKind, listed: boolean, description = "") => {
  const room = channels.createTemporary(index.id, name, kind, listed, description);
  lastActive.set(room.id, room.createdAt);
  // The creator gets every key of the new room.
  return roomView(room, true);
};

// Deletes a channel of any kind with everything it owns: sockets (closed with 4002), room state, chastity locks, and
// for an index all of its rooms. Returns false for an unknown id.
export const closeChannel = (id: string): boolean => {
  const channel = channels.get(id);
  if (!channel) return false;
  if (channel.kind === "index") for (const room of channels.temporary(id)) closeChannel(room.id);
  channels.remove(id);
  lastActive.delete(id);
  disconnect(id, "both");
  deleteRoom(id);
  deleteChannelLocks(id);
  return true;
};

// Deletes rooms that stayed empty for the grace period. Exported for tests; the timer below calls it.
export const sweepRooms = (now = Date.now()) => {
  for (const room of channels.temporary()) {
    if (isOccupied(room.id)) lastActive.set(room.id, now);
    else if (now - (lastActive.get(room.id) ?? room.createdAt) >= env.INDEX_ROOM_GRACE_MS) closeChannel(room.id);
  }
};

const SWEEP_MS = Math.max(100, Math.min(30_000, Math.floor(env.INDEX_ROOM_GRACE_MS / 4)));
setInterval(() => sweepRooms(), SWEEP_MS).unref?.();
