import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { env } from "@misc/env";

// "index": a lobby with one shared key (`deviceKey`, opened at /index/<key>) where anyone holding it lists and creates
// temporary rooms. Its controllerKey is unused, and neither key opens a controller or device socket.
export type ChannelKind = "direct" | "hub" | "index";
export type RoomKind = "direct" | "hub";

export interface Channel {
  id: string;
  name: string;
  // Free text shown to masters and slaves of a hub ("" when none).
  description: string;
  kind: ChannelKind;
  controllerKey: string;
  deviceKey: string;
  createdAt: number;
  // Temporary rooms only (memory, never in SQLite): the id of the index that created it, and whether the index lists it.
  index?: string;
  listed?: boolean;
}

mkdirSync(dirname(env.DB_PATH), { recursive: true });
// Exported for the hub lock store (hub-lock-store.m.ts), which keeps its tables in the same database.
export const db = new Database(env.DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL");
db.exec(`CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, controller_key TEXT NOT NULL UNIQUE,
  device_key TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
)`);
const columns = db.query("PRAGMA table_info(channels)").all() as { name: string }[];
if (!columns.some(column => column.name === "kind")) {
  db.exec("ALTER TABLE channels ADD COLUMN kind TEXT NOT NULL DEFAULT 'direct'");
}
if (!columns.some(column => column.name === "description")) {
  db.exec("ALTER TABLE channels ADD COLUMN description TEXT NOT NULL DEFAULT ''");
}

// Aliases map the snake_case columns onto the camelCase Channel shape.
const selectColumns =
  "id, name, description, kind, controller_key AS controllerKey, device_key AS deviceKey, created_at AS createdAt";

const generateKey = () => randomBytes(16).toString("hex");

// Temporary rooms of index channels live here only, so a restart forgets them. Copies go out, so callers cannot
// change a room without going through this module.
const temporary = new Map<string, Channel>();
const copy = (channel: Channel | undefined) => (channel ? { ...channel } : null);
const temporaryBy = (field: "controllerKey" | "deviceKey", value: string) =>
  copy([...temporary.values()].find(channel => channel[field] === value));

const getChannel = (id: string) =>
  (db.query(`SELECT ${selectColumns} FROM channels WHERE id = ?`).get(id) as Channel | null) ?? copy(temporary.get(id));

// For a hub, deviceKey is the join key that every bridge uses.
const createChannel = (name: string, kind: ChannelKind): Channel => {
  const channel: Channel = {
    id: randomUUID(),
    name,
    description: "",
    kind,
    controllerKey: generateKey(),
    deviceKey: generateKey(),
    createdAt: Date.now(),
  };
  db.query(
    "INSERT INTO channels (id, name, kind, controller_key, device_key, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(channel.id, channel.name, channel.kind, channel.controllerKey, channel.deviceKey, channel.createdAt);
  return channel;
};

// A temporary room of an index channel (memory only).
const createTemporary = (index: string, name: string, kind: RoomKind, listed: boolean, description = ""): Channel => {
  const channel: Channel = {
    id: randomUUID(),
    name,
    description,
    kind,
    controllerKey: generateKey(),
    deviceKey: generateKey(),
    createdAt: Date.now(),
    index,
    listed,
  };
  temporary.set(channel.id, channel);
  return { ...channel };
};

// Changes the name and/or description; an omitted field stays as it is. Returns null for an unknown id.
const updateChannel = (id: string, changes: { name?: string; description?: string }) => {
  const room = temporary.get(id);
  if (room) {
    if (changes.name !== undefined) room.name = changes.name;
    if (changes.description !== undefined) room.description = changes.description;
    return { ...room };
  }
  if (changes.name !== undefined) db.query("UPDATE channels SET name = ? WHERE id = ?").run(changes.name, id);
  if (changes.description !== undefined) {
    db.query("UPDATE channels SET description = ? WHERE id = ?").run(changes.description, id);
  }
  return getChannel(id);
};

const removeChannel = (id: string) =>
  temporary.delete(id) || db.query("DELETE FROM channels WHERE id = ?").run(id).changes > 0;

const rotateKey = (id: string, which: "controller" | "device") => {
  const room = temporary.get(id);
  if (room) {
    room[which === "controller" ? "controllerKey" : "deviceKey"] = generateKey();
    return { ...room };
  }
  const column = which === "controller" ? "controller_key" : "device_key";
  db.query(`UPDATE channels SET ${column} = ? WHERE id = ?`).run(generateKey(), id);
  return getChannel(id);
};

export const channels = {
  // Stored channels first, then temporary rooms, each oldest first.
  all: () => [
    ...(db.query(`SELECT ${selectColumns} FROM channels ORDER BY created_at, id`).all() as Channel[]),
    ...[...temporary.values()].sort((a, b) => a.createdAt - b.createdAt).map(channel => ({ ...channel })),
  ],
  get: getChannel,
  // Controller and device sockets: direct and hub channels only, so an index key never opens a room socket.
  byControllerKey: (value: string) =>
    (db.query(`SELECT ${selectColumns} FROM channels WHERE controller_key = ? AND kind != 'index'`).get(value) as Channel | null) ??
    temporaryBy("controllerKey", value),
  byDeviceKey: (value: string) =>
    (db.query(`SELECT ${selectColumns} FROM channels WHERE device_key = ? AND kind != 'index'`).get(value) as Channel | null) ??
    temporaryBy("deviceKey", value),
  byIndexKey: (value: string) =>
    db.query(`SELECT ${selectColumns} FROM channels WHERE device_key = ? AND kind = 'index'`).get(value) as Channel | null,
  // Temporary rooms, all of them or those of one index.
  temporary: (index?: string) =>
    [...temporary.values()]
      .filter(channel => index === undefined || channel.index === index)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(channel => ({ ...channel })),
  create: createChannel,
  createTemporary,
  update: updateChannel,
  remove: removeChannel,
  rotate: rotateKey,
};
