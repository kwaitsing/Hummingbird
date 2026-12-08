import { pairingOn, shareLink, type Pairing } from "./pairing";

// Index channels (server docs/INDEX.md): one shared key lists the index's rooms and creates temporary ones, over plain
// HTTP. Each room is an ordinary hub or direct channel with its own Master (control) and Slave (device) keys; the apps
// join it through those, like through any pairing link. Rooms are deleted once nobody has been connected for a while.

export type RoomKind = "hub" | "direct";

/** A slave of a room as the index shows it: name and cover set (the masters' view). */
export interface RoomProfile {
  name: string;
  /** "" when none. */
  description: string;
  /** Image path on the server origin (see roomImageUrl). */
  cover: string;
}

export interface IndexRoom {
  id: string;
  /** "" for single channels, which are shown by their slave's profile instead. */
  name: string;
  /** "" when none (always "" for single channels and from older servers). */
  description: string;
  kind: RoomKind;
  /** False for a private room: not in the index list, shared by its links only. */
  listed: boolean;
  controllerKey: string;
  /** Slave key. Missing for a single channel in a listing: only the room's creator gets it (in the create reply). */
  deviceKey?: string;
  /** Connected masters and slaves. */
  masters: number;
  slaves: number;
  /** Profiles of the connected slaves that have a name and a cover ([] from older servers). */
  profiles: RoomProfile[];
  createdAt: number;
  /** Since when nobody has been connected (ms), or null while someone is. */
  emptySince: number | null;
}

export interface IndexListing {
  name: string;
  description: string;
  rooms: IndexRoom[];
}

export interface NewRoom {
  /** Group rooms only: a single channel has no name. */
  name?: string;
  kind: RoomKind;
  private: boolean;
  /** Group rooms only. */
  description?: string;
}

/** Room names: 1–64 code points after trimming, one line (the server's rule). */
export const ROOM_NAME_MAX = 64;
export const parseRoomName = (value: string): string | null => {
  const name = value.trim();
  const length = Array.from(name).length;
  return length >= 1 && length <= ROOM_NAME_MAX && !/[\u0000-\u001F\u007F]/.test(name) ? name : null;
};

/** Room descriptions (group rooms): trimmed, CRLF/CR become LF, at most 500 code points (the server's rule). */
export const ROOM_DESCRIPTION_MAX = 500;
export const parseRoomDescription = (value: string): string | null => {
  const text = value.replace(/\r\n?/g, "\n").trim();
  if (/[\u0000-\u0008\u000B-\u001F\u007F]/.test(text)) return null;
  return Array.from(text).length <= ROOM_DESCRIPTION_MAX ? text : null;
};

const KEY = /^[0-9a-f]{32}$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const parseProfile = (value: unknown): RoomProfile | null => {
  if (!isRecord(value) || typeof value.name !== "string" || typeof value.cover !== "string") return null;
  if (value.description !== undefined && typeof value.description !== "string") return null;
  return { name: value.name, description: typeof value.description === "string" ? value.description : "", cover: value.cover };
};

/** Validates one room from the server, or null. */
export const parseIndexRoom = (value: unknown): IndexRoom | null => {
  if (!isRecord(value)) return null;
  const { id, name, kind, listed, controllerKey, deviceKey, masters, slaves, createdAt, emptySince } = value;
  if (typeof id !== "string" || typeof name !== "string" || (kind !== "hub" && kind !== "direct")) return null;
  if (value.description !== undefined && typeof value.description !== "string") return null;
  const description = typeof value.description === "string" ? value.description : "";
  if (typeof listed !== "boolean" || typeof controllerKey !== "string" || !KEY.test(controllerKey)) return null;
  if (deviceKey !== undefined && (typeof deviceKey !== "string" || !KEY.test(deviceKey))) return null;
  if (!count(masters) || !count(slaves) || !count(createdAt) || (emptySince !== null && !count(emptySince))) return null;
  if (value.profiles !== undefined && !Array.isArray(value.profiles)) return null;
  const profiles: RoomProfile[] = [];
  for (const entry of (value.profiles as unknown[] | undefined) ?? []) {
    const profile = parseProfile(entry);
    if (!profile) return null;
    profiles.push(profile);
  }
  return {
    id, name, description, kind, listed, controllerKey,
    ...(typeof deviceKey === "string" ? { deviceKey } : {}),
    masters, slaves, profiles, createdAt, emptySince,
  };
};

/** Validates an index listing, or null. A malformed room fails the whole listing. */
export const parseIndexListing = (value: unknown): IndexListing | null => {
  if (!isRecord(value) || value.kind !== "index" || typeof value.name !== "string" || !Array.isArray(value.rooms)) return null;
  const description = typeof value.description === "string" ? value.description : "";
  const rooms: IndexRoom[] = [];
  for (const entry of value.rooms) {
    const room = parseIndexRoom(entry);
    if (!room) return null;
    rooms.push(room);
  }
  return { name: value.name, description, rooms };
};

/** Absolute URL of a room image path (a slave cover) on the index's server. */
export const roomImageUrl = (index: Pairing, path: string): string => new URL(path, shareLink(index)).href;

/** What names a room in a list: its name, or for a single channel its slave's name (null while it has none). */
export const roomTitle = (room: IndexRoom): string | null => room.name || room.profiles[0]?.name || null;

/** Thrown by fetchIndex and createIndexRoom. `status` is the HTTP status, or 0 when the server was not reached. */
export class IndexError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const errorOf = async (response: Response) => {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string") return new IndexError(body.error, response.status);
  } catch {
    // Not JSON.
  }
  return new IndexError(`HTTP ${response.status}`, response.status);
};

const request = async (url: string, init?: RequestInit) => {
  try {
    return await fetch(url, { cache: "no-store", ...init });
  } catch (error) {
    throw new IndexError(error instanceof Error ? error.message : String(error), 0);
  }
};

/** Lists the index's listed rooms. A 401 means the index is gone or its key was rotated. */
export const fetchIndex = async (index: Pairing): Promise<IndexListing> => {
  const response = await request(shareLink(index), { headers: { accept: "application/json" } });
  if (!response.ok) throw await errorOf(response);
  const listing = parseIndexListing(await response.json());
  if (!listing) throw new IndexError("Unexpected reply", response.status);
  return listing;
};

/** Creates a temporary room and returns it with its keys. */
export const createIndexRoom = async (index: Pairing, room: NewRoom): Promise<IndexRoom> => {
  const response = await request(`${shareLink(index)}/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(room),
  });
  if (!response.ok) throw await errorOf(response);
  const created = parseIndexRoom(await response.json());
  if (!created) throw new IndexError("Unexpected reply", response.status);
  return created;
};

/** A room's name (a single channel: its slave's, "" while none) and kind, read from its Master address. */
export interface RoomInfo {
  name: string;
  kind: string;
}

/** Looks a room up by its controller key (`/control/<key>/info`): null once the room is gone (401), whatever the index
 * lists. Throws IndexError when the server was not reached or answered otherwise. */
export const fetchRoomInfo = async (index: Pairing, room: Pick<IndexRoom, "controllerKey">): Promise<RoomInfo | null> => {
  const response = await request(`${shareLink(pairingOn(index, "control", room.controllerKey))}/info`);
  if (response.status === 401) return null;
  if (!response.ok) throw await errorOf(response);
  const body = (await response.json()) as unknown;
  if (!isRecord(body) || typeof body.name !== "string" || typeof body.kind !== "string") throw new IndexError("Unexpected reply", response.status);
  return { name: body.name, kind: body.kind };
};

/** The listing with this app's own rooms (as created, with their keys) folded in: a listed one gets its slave key back
 * (a single channel's is left out of listings), and `extra` (own rooms that still exist but are not listed, i.e.
 * private ones) come first. Returns the rooms and the ids of the own ones. */
export const withOwnRooms = (listed: IndexRoom[], own: IndexRoom[], extra: IndexRoom[]): { rooms: IndexRoom[]; ownIds: Set<string> } => {
  const keys = new Map(own.filter((room) => room.deviceKey).map((room) => [room.id, room.deviceKey!]));
  const listedIds = new Set(listed.map((room) => room.id));
  const rooms = [
    ...extra.filter((room) => !listedIds.has(room.id)),
    ...listed.map((room) => (room.deviceKey || !keys.has(room.id) ? room : { ...room, deviceKey: keys.get(room.id)! })),
  ];
  return { rooms, ownIds: new Set(own.map((room) => room.id)) };
};
