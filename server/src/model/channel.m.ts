import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { env } from "@misc/env";

export type ChannelKind = "direct" | "hub";

export interface Channel {
  id: string;
  name: string;
  kind: ChannelKind;
  controllerKey: string;
  deviceKey: string;
  createdAt: number;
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

// Aliases map the snake_case columns onto the camelCase Channel shape.
const selectColumns =
  "id, name, kind, controller_key AS controllerKey, device_key AS deviceKey, created_at AS createdAt";

const generateKey = () => randomBytes(16).toString("hex");

const getChannel = (id: string) =>
  db.query(`SELECT ${selectColumns} FROM channels WHERE id = ?`).get(id) as Channel | null;

// For a hub, deviceKey is the join key that every bridge uses.
const createChannel = (name: string, kind: ChannelKind): Channel => {
  const channel: Channel = {
    id: randomUUID(),
    name,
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

const renameChannel = (id: string, name: string) => {
  db.query("UPDATE channels SET name = ? WHERE id = ?").run(name, id);
  return getChannel(id);
};

const removeChannel = (id: string) => db.query("DELETE FROM channels WHERE id = ?").run(id).changes > 0;

const rotateKey = (id: string, which: "controller" | "device") => {
  const column = which === "controller" ? "controller_key" : "device_key";
  db.query(`UPDATE channels SET ${column} = ? WHERE id = ?`).run(generateKey(), id);
  return getChannel(id);
};

export const channels = {
  all: () => db.query(`SELECT ${selectColumns} FROM channels ORDER BY created_at, id`).all() as Channel[],
  get: getChannel,
  byControllerKey: (value: string) =>
    db.query(`SELECT ${selectColumns} FROM channels WHERE controller_key = ?`).get(value) as Channel | null,
  byDeviceKey: (value: string) =>
    db.query(`SELECT ${selectColumns} FROM channels WHERE device_key = ?`).get(value) as Channel | null,
  create: createChannel,
  rename: renameChannel,
  remove: removeChannel,
  rotate: rotateKey,
};
