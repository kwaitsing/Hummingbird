import { t, type MessageKey } from "../i18n";
import { session } from "./session";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function isUnauthorized(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

// Known English error texts (from this client and the server API) mapped to catalog keys.
const KNOWN_ERRORS: Record<string, MessageKey> = {
  "request failed": "error.requestFailed",
  "network error": "error.network",
  unauthorized: "error.unauthorized",
  "not found": "error.notFound",
  "invalid body": "error.invalidRequest",
  "invalid request": "error.invalidRequest",
  "channel not found": "error.channelNotFound",
  "slave not found": "error.slaveNotFound",
  "device not found": "error.deviceNotFound",
  "cover not found": "error.coverNotFound",
  "device link is not connected": "error.deviceNotConnected",
  "device disconnected": "error.deviceDisconnected",
  "invalid output value": "error.invalidOutput",
  "invalid output or value": "error.invalidOutput",
  "invalid normalized value": "error.invalidOutput",
  "invalid feature index": "error.invalidFeature",
  "invalid feature or output": "error.invalidFeature",
  "invalid duration": "error.invalidDuration",
};

// Translated message for an error shown to the user. Unknown server texts are shown as they are.
export function messageOf(err: unknown): string {
  const raw = err instanceof Error ? err.message.trim() : "";
  if (!raw) return t("error.requestFailed");
  const known = KNOWN_ERRORS[raw.toLowerCase()];
  if (known) return t(known);
  const status = /^Error (\d+)$/.exec(raw);
  return status ? t("error.status", { status: status[1]! }) : raw;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// Server errors are { error: string | object }. Only a short string is shown.
function errorText(err: unknown, status: number): string {
  if (typeof err === "string" && err) return err.slice(0, 200);
  if (isRecord(err) && typeof err.message === "string" && err.message) {
    return err.message.slice(0, 200);
  }
  return `Error ${status}`;
}

async function request<T>(
  method: string,
  path: string,
  body: unknown,
  token: string | null,
  signal?: AbortSignal,
): Promise<T> {
  if (!token) throw new ApiError(401, "Unauthorized");

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const init: RequestInit = { method, headers, cache: "no-store", signal };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, "Network error");
  }

  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, errorText(isRecord(json) ? json.error : undefined, res.status));
  }
  return (isRecord(json) ? json.data : null) as T;
}

// Calls with the current session token. A 401 clears the session, unless the
// token has already been replaced by a newer login.
function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const used = session.getToken();
  return request<T>(method, path, body, used, signal).catch((err: unknown) => {
    if (isUnauthorized(err) && used && session.getToken() === used) {
      session.clear("expired");
    }
    throw err;
  });
}

// Binary GET with the session token (bridge covers). Same 401 handling as `call`.
export async function getBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const used = session.getToken();
  if (!used) throw new ApiError(401, "Unauthorized");

  let res: Response;
  try {
    res = await fetch(path, { headers: { Authorization: `Bearer ${used}` }, cache: "no-store", signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError(0, "Network error");
  }

  if (!res.ok) {
    if (res.status === 401 && session.getToken() === used) session.clear("expired");
    throw new ApiError(res.status, `Error ${res.status}`);
  }
  return res.blob();
}

export const api = {
  get: <T = unknown>(path: string) => call<T>("GET", path),
  post: <T = unknown>(path: string, body?: unknown, signal?: AbortSignal) => call<T>("POST", path, body, signal),
  patch: <T = unknown>(path: string, body?: unknown) => call<T>("PATCH", path, body),
  del: <T = unknown>(path: string) => call<T>("DELETE", path),
};

// Used by the login view with a candidate token that is not stored yet.
export function verifyToken(candidate: string): Promise<unknown> {
  return request("GET", "/api/auth", undefined, candidate);
}
