import { randomBytes } from "node:crypto";

// Optional absolute http(s) URL of a companion PWA. Empty or unset → null.
// Normalized without a trailing slash. Throws at import time, so a bad value stops the server before it listens.
const readAppUrl = (name: string, value: string | undefined): string | null => {
  const raw = value?.trim() ?? "";
  if (!raw) return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid ${name}: must be an absolute http(s) URL (got ${JSON.stringify(raw)})`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Invalid ${name}: must use http or https (got ${JSON.stringify(raw)})`);
  }
  return url.toString().replace(/\/+$/, "");
};

// Optional public origin of this server (http(s)://host[:port], no path). Empty or unset → null.
// When set, every pairing link the server and dashboard hand out uses it instead of the host a request came in on.
const readPublicUrl = (value: string | undefined): string | null => {
  const url = readAppUrl("PUBLIC_URL", value);
  if (url === null) return null;
  const parsed = new URL(url);
  if (parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error(`Invalid PUBLIC_URL: must be an origin only, like https://hb.example.com (got ${JSON.stringify(value?.trim())})`);
  }
  return parsed.origin;
};

// A non-negative integer of milliseconds, or the default when unset or empty. Throws at import time otherwise.
const readMs = (name: string, value: string | undefined, fallback: number): number => {
  const raw = value?.trim() ?? "";
  if (!raw) return fallback;
  const ms = Number(raw);
  if (!Number.isSafeInteger(ms) || ms < 0) throw new Error(`Invalid ${name}: must be a whole number of milliseconds ≥ 0 (got ${JSON.stringify(raw)})`);
  return ms;
};

const generatedToken = !process.env.ADMIN_TOKEN;
export const env = {
  HOST: process.env.HOST || "0.0.0.0",
  PORT: Number(process.env.PORT || 3000),
  ADMIN_TOKEN: process.env.ADMIN_TOKEN || randomBytes(32).toString("hex"),
  DB_PATH: process.env.DB_PATH || "./data/hummingbird.sqlite",
  PUBLIC_URL: readPublicUrl(process.env.PUBLIC_URL),
  CONTROLLER_APP_URL: readAppUrl("CONTROLLER_APP_URL", process.env.CONTROLLER_APP_URL),
  ENDDEV_APP_URL: readAppUrl("ENDDEV_APP_URL", process.env.ENDDEV_APP_URL),
  // How long a photo stays fetchable after its verdict. Milliseconds; defaults to 60 s.
  HUB_PHOTO_RETENTION_MS: Number(process.env.HUB_PHOTO_RETENTION_MS || 60000),
  // How long a temporary room of an index channel may stay empty (no master, no slave) before it is deleted.
  // Milliseconds; defaults to 10 minutes.
  INDEX_ROOM_GRACE_MS: Number(process.env.INDEX_ROOM_GRACE_MS || 600000),
  // How long a slave whose connection dropped keeps its place (id, tasks, photo request, paused punishment) while it
  // reconnects. Milliseconds; defaults to 60 s. 0 drops a slave as soon as its socket closes.
  SLAVE_RESUME_GRACE_MS: readMs("SLAVE_RESUME_GRACE_MS", process.env.SLAVE_RESUME_GRACE_MS, 60000),
};

if (generatedToken) console.log(`Generated ADMIN_TOKEN: ${env.ADMIN_TOKEN}`);
