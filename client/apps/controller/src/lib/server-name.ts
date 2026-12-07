// Display names of saved servers. Pure helpers (no storage), so they can be unit-tested.
// The server publishes its channel name at GET /control/<key>/info and in `welcome.name` / `hub.name`
// (server docs/API.md, HUB.md). A name the user typed or edited is never replaced.

export const INFO_TIMEOUT_MS = 5000;
const MAX_NAME_LENGTH = 64;

export interface NamedServer { name: string; url: string; /** True when the user chose the name; false or absent for automatic names. */ named?: boolean }
export interface ServerInfo { name: string; kind: "direct" | "hub" }

/** Fallback label before the server name is known: host and key prefix. */
export const fallbackServerName = (host: string, key: string): string => `${host} · ${key.slice(0, 4)}`;

/** The fallback label of a saved ws(s)://host/control/<key> URL, or null when the URL is not one. */
export const fallbackNameOf = (wsUrl: string): string | null => {
  try {
    const url = new URL(wsUrl);
    const key = /^\/control\/([0-9a-f]{32})\/?$/i.exec(url.pathname)?.[1];
    return key ? fallbackServerName(url.host, key.toLowerCase()) : null;
  } catch {
    return null;
  }
};

/**
 * Whether the server's own name may replace the stored one. Servers saved before the `named` flag existed count as
 * automatic only while they still carry the fallback label.
 */
export const isAutoNamed = (server: NamedServer): boolean =>
  server.named === undefined ? server.name === fallbackNameOf(server.url) : !server.named;

/** A usable server-provided name: trimmed, non-empty, at most 64 characters. */
export const cleanServerName = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name && Array.from(name).length <= MAX_NAME_LENGTH ? name : null;
};

/** http(s)://host/control/<key>/info for a saved ws(s)://host/control/<key> URL. */
export const infoUrlFor = (wsUrl: string): string => {
  const url = new URL(wsUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/info`;
  url.search = "";
  url.hash = "";
  return url.href;
};

export const parseServerInfo = (value: unknown): ServerInfo | null => {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const name = cleanServerName(record.name);
  if (name === null || (record.kind !== "direct" && record.kind !== "hub")) return null;
  return { name, kind: record.kind };
};

/** Fetches the channel name and kind. Null on any failure or after `timeoutMs`. */
export const fetchServerInfo = async (wsUrl: string, timeoutMs = INFO_TIMEOUT_MS, fetcher: typeof fetch = fetch): Promise<ServerInfo | null> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(infoUrlFor(wsUrl), { cache: "no-store", signal: controller.signal });
    if (!response.ok) return null;
    return parseServerInfo(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

/** The server after learning its name: unchanged when the user named it or the name is unusable or the same. */
export const withServerName = <T extends NamedServer>(server: T, name: unknown): T => {
  const clean = cleanServerName(name);
  if (clean === null || !isAutoNamed(server) || (server.name === clean && server.named === false)) return server;
  return { ...server, name: clean, named: false };
};
