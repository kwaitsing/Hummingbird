import { t, type MessageKey } from "./messages";

// Pairing URLs for Hummingbird endpoints, shared as plain links (a phone camera opens them; the server redirects
// to the right app) and accepted in WebSocket form too:
//   https://host/control/<32 hex>   (or wss://)  Master → server (Hummingbird controller protocol)
//   https://host/device/<32 hex>    (or wss://)  Slave → server (Hummingbird device protocol)
//   https://host/index/<32 hex>     (or wss://)  index channel: lists and creates temporary rooms over HTTP (both apps)
// Older Master links use /buttplug/<key>; they are accepted and rewritten to /control/<key>.
// http(s) maps to ws(s); Pairing.url is always the WebSocket form used to connect.
// The key is the credential; keep it out of logs and UI (use redactPairing for display).

export type PairingKind = "control" | "device" | "index";

export interface Pairing {
  kind: PairingKind;
  /** Canonical WebSocket URL: ws(s)://host/kind/key, key lowercase. */
  url: string;
  /** Host with port if present, e.g. "example.com" or "localhost:3000". */
  host: string;
  key: string;
}

export type PairingResult = { ok: true; pairing: Pairing } | { ok: false; reason: string };

const KEY_PATTERN = /^[0-9a-f]{32}$/i;
const PATH_PATTERN = /^\/(control|buttplug|device|index)\/([^/]+)\/?$/;
const DEEP_LINK_PREFIX = "#/pair?";

// `reason` is translated to the current locale when the result is created.
const fail = (key: MessageKey): PairingResult => ({ ok: false, reason: t(key) });

// Validates a pasted or scanned address, or an app deep link wrapping one (see buildDeepLink).
// `expected` rejects a valid address of the other kind.
export const parsePairingUrl = (input: string, expected?: PairingKind): PairingResult => parseAddress(input, expected, true);

const parseAddress = (input: string, expected: PairingKind | undefined, allowDeepLink: boolean): PairingResult => {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return fail("notUrl");
  }
  // An app deep link (http(s)://app/#/pair?url=<ws URL>), e.g. from a dashboard QR code: validate the wrapped address.
  // Only one level of wrapping: the wrapped address itself must be a plain pairing link.
  if (allowDeepLink && (url.protocol === "http:" || url.protocol === "https:") && url.hash.startsWith(DEEP_LINK_PREFIX)) {
    const inner = readDeepLink(url.hash);
    if (!inner) return fail("noPairingAddress");
    return parseAddress(inner, expected, false);
  }
  const scheme = ({ "ws:": "ws:", "wss:": "wss:", "http:": "ws:", "https:": "wss:" } as Record<string, string>)[url.protocol];
  if (!scheme) return fail("useWs");
  if (url.username || url.password) return fail("noCredentials");
  if (url.search || url.hash) return fail("unexpectedQuery");

  const match = PATH_PATTERN.exec(url.pathname);
  if (!match) return fail("badPath");
  const kind: PairingKind = match[1] === "device" || match[1] === "index" ? match[1] : "control";
  const key = (match[2] ?? "").toLowerCase();
  if (!KEY_PATTERN.test(key)) return fail("badKey");
  if (expected !== undefined && expected !== kind) {
    if (kind === "index") return fail("isIndex");
    if (expected === "index") return fail("notIndex");
    return fail(kind === "control" ? "masterNotSlave" : "slaveNotMaster");
  }

  return {
    ok: true,
    pairing: {
      kind,
      url: `${scheme}//${url.host}/${kind}/${key}`,
      host: url.host,
      key,
    },
  };
};

// The pairing of another endpoint on the same server, e.g. a room's /control or /device address from an index.
// Keeps the scheme (ws/wss) and host of `base`. `key` must be 32 hex characters.
export const pairingOn = (base: Pairing, kind: PairingKind, key: string): Pairing => {
  const result = parseAddress(`${base.url.startsWith("wss:") ? "wss:" : "ws:"}//${base.host}/${kind}/${key}`, kind, false);
  if (!result.ok) throw new Error(result.reason);
  return result.pairing;
};

// Builds a deep link that opens (or pre-fills) the app at `#/pair?url=…`. The fragment is never sent to a server.
export const buildDeepLink = (appOrigin: string, pairingUrl: string): string =>
  `${appOrigin.replace(/\/$/, "")}/${DEEP_LINK_PREFIX}url=${encodeURIComponent(pairingUrl)}`;

// Reads the pairing URL from a deep-link hash, or null when the hash is not a pair link.
// The result is unvalidated; pass it to parsePairingUrl.
export const readDeepLink = (hash: string = location.hash): string | null => {
  if (!hash.startsWith(DEEP_LINK_PREFIX)) return null;
  return new URLSearchParams(hash.slice(DEEP_LINK_PREFIX.length)).get("url");
};

// Shareable http(s) form of a pairing (what the dashboard shows and QR codes carry).
export const shareLink = (pairing: Pairing): string =>
  `${pairing.url.startsWith("wss:") ? "https:" : "http:"}//${pairing.host}/${pairing.kind}/${pairing.key}`;

// Display form without the full key: "host/kind/abcd…".
export const redactPairing = (pairing: Pairing): string => `${pairing.host}/${pairing.kind}/${pairing.key.slice(0, 4)}…`;
