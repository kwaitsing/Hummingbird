import { env } from "@misc/env";

// Pairing links are plain http(s) URLs: http(s)://host/control/<key> (Master) and http(s)://host/device/<key> (Slave).
// Apps and WebSocket clients upgrade the same path. A browser that opens one (e.g. a phone camera scanning the QR)
// is redirected to the matching app with the link in the URL fragment, which is never sent to the app's host.
// Runs in onRequest, before routing and before urnLogger, so the key in the path is never logged.
// Links from before the Buttplug removal (/buttplug/<key>) still open the Master app, rewritten to /control/<key>.

const PAIR_PATH = /^\/(control|buttplug|device)\/([0-9a-fA-F]{32})\/?$/;

const first = (value: string | null) => value?.split(",")[0]?.trim() || null;

// PUBLIC_URL when set, otherwise the public origin as the browser saw it, through Caddy and any outer proxy.
const publicOrigin = (request: Request, url: URL) => {
  if (env.PUBLIC_URL) return env.PUBLIC_URL;
  const proto = first(request.headers.get("x-forwarded-proto")) ?? url.protocol.replace(":", "");
  const host = first(request.headers.get("x-forwarded-host")) ?? request.headers.get("host") ?? url.host;
  return `${proto === "https" ? "https" : "http"}://${host}`;
};

const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };

export const pairRedirect = (request: Request): Response | undefined => {
  if (request.method !== "GET" && request.method !== "HEAD") return;
  if (request.headers.get("upgrade")?.toLowerCase() === "websocket") return;
  const url = new URL(request.url);
  const match = PAIR_PATH.exec(url.pathname);
  if (!match) return;
  const kind = match[1] === "device" ? "device" : "control";
  const link = `${publicOrigin(request, url)}/${kind}/${match[2]!.toLowerCase()}`;
  const app = kind === "control" ? env.CONTROLLER_APP_URL : env.ENDDEV_APP_URL;
  if (app) {
    return new Response(null, { status: 302, headers: { ...headers, location: `${app}/#/pair?url=${encodeURIComponent(link)}` } });
  }
  const name = kind === "control" ? "Master" : "Slave";
  return new Response(`Open this link in the Hummingbird ${name} app (scan it or paste it there).\n`, {
    status: 200,
    headers: { ...headers, "content-type": "text/plain; charset=utf-8" },
  });
};
