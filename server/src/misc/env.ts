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

const generatedToken = !process.env.ADMIN_TOKEN;
export const env = {
  HOST: process.env.HOST || "0.0.0.0",
  PORT: Number(process.env.PORT || 3000),
  ADMIN_TOKEN: process.env.ADMIN_TOKEN || randomBytes(32).toString("hex"),
  DB_PATH: process.env.DB_PATH || "./data/hummingbird.sqlite",
  CONTROLLER_APP_URL: readAppUrl("CONTROLLER_APP_URL", process.env.CONTROLLER_APP_URL),
  ENDDEV_APP_URL: readAppUrl("ENDDEV_APP_URL", process.env.ENDDEV_APP_URL),
  // How long a photo stays fetchable after its verdict. Milliseconds; defaults to 60 s.
  HUB_PHOTO_RETENTION_MS: Number(process.env.HUB_PHOTO_RETENTION_MS || 60000),
  // How long a temporary room of an index channel may stay empty (no master, no slave) before it is deleted.
  // Milliseconds; defaults to 10 minutes.
  INDEX_ROOM_GRACE_MS: Number(process.env.INDEX_ROOM_GRACE_MS || 600000),
};

if (generatedToken) console.log(`Generated ADMIN_TOKEN: ${env.ADMIN_TOKEN}`);
