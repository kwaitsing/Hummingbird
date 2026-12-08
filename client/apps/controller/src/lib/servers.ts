import { collection, newId, parsePairingUrl, type Pairing } from "@hummingbird/core";
import { fallbackServerName, fetchServerInfo, withServerName } from "./server-name";

export interface Server {
  id: string;
  name: string;
  url: string;
  createdAt: number;
  lastUsed: number;
  /** True when the user typed or edited the name; the server's own name never replaces it then (lib/server-name.ts). */
  named?: boolean;
}
export const servers = collection<Server>("servers");

// Keep index sessions available for reconnects and browser Back within this page lifetime.
const indexRooms = new Map<string, Server>();
export const openIndexRoom = (pairing: Pairing, title: string | null): Server => {
  const existing = indexRooms.get(pairing.url);
  if (existing) return existing;
  const now = Date.now();
  const room = { id: newId(), name: title ?? fallbackServerName(pairing.host, pairing.key), url: pairing.url, createdAt: now, lastUsed: now };
  indexRooms.set(pairing.url, room);
  return room;
};
export const findIndexRoom = (id: string) => Array.from(indexRooms.values()).find(room => room.id === id);

/** Stores the server's own name unless the user named it. Re-reads the entry, so concurrent edits are kept. */
export const applyServerName = async (id: string, name: unknown): Promise<void> => {
  const current = await servers.get(id);
  if (!current) return;
  const next = withServerName(current, name);
  if (next !== current) await servers.put(id, next);
};

/** Fetches the channel name from the server and applies it. Never throws; a failure keeps the current name. */
export const refreshServerName = async (id: string, url: string): Promise<void> => {
  const info = await fetchServerInfo(url);
  if (info) await applyServerName(id, info.name).catch(() => {});
};

/** Records a successful connection, plus the channel name from the welcome when the server sent one. */
export const touchServer = async (id: string, url: string, name?: string): Promise<void> => {
  const current = await servers.get(id);
  if (!current) return;
  await servers.put(id, withServerName({ ...current, url, lastUsed: Date.now() }, name));
};

/** `automatic`: `name` is a suggestion (e.g. a single room's slave), not typed by the user, so the server's own name
 * may still replace it. */
export const addServer = async (url: string, name?: string, automatic = false): Promise<Server> => {
  const result = parsePairingUrl(url, "control");
  if (!result.ok) throw new Error(result.reason);
  const existing = (await servers.list()).find(({ value }) => {
    const parsed = parsePairingUrl(value.url, "control");
    return parsed.ok && parsed.pairing.url === result.pairing.url;
  });
  if (existing) return existing.value;
  const typed = name?.trim() ?? "";
  const server: Server = {
    id: newId(),
    name: typed || fallbackServerName(result.pairing.host, result.pairing.key),
    url: result.pairing.url,
    createdAt: Date.now(),
    lastUsed: Date.now(),
    named: typed !== "" && !automatic,
  };
  await servers.put(server.id, server);
  // Without a typed name, the server's own name replaces the host label once it arrives (non-blocking).
  if (!typed) void refreshServerName(server.id, server.url);
  return server;
};
