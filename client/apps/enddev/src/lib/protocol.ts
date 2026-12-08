import type { ButtplugClientDevice, DeviceFeature } from "buttplug";

export const MAX_MESSAGE_BYTES = 65536;
export const MAX_DEVICES = 32;
export const MAX_FEATURES = 64;
export const MAX_STRING_LENGTH = 128;
export type Wire = Record<string, unknown> & { type: string };
export type Feature = { index: number; description: string; output?: Record<string, { value: number[]; duration?: number[] }>; input?: Record<string, { command: string[]; value: number[][] }> };
export const snake = (s: string): string => s.replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
const outputs = new Set(["vibrate", "rotate", "oscillate", "constrict", "spray", "temperature", "led", "position", "hw_position_with_duration"]);

// v4's public device.features map exposes command methods, but not feature metadata/ranges.
// Isolate this compatibility access until buttplug exposes that metadata publicly.
export const deviceFeatureMetadata = (device: ButtplugClientDevice): Record<string, DeviceFeature> => {
  const info = (device as unknown as { _deviceInfo?: { DeviceFeatures?: unknown } })._deviceInfo;
  const features = info?.DeviceFeatures;
  if (!features || typeof features !== "object" || Array.isArray(features)) throw new Error("Buttplug device feature metadata is unavailable");
  return features as Record<string, DeviceFeature>;
};

// v4 OutputCmd "Command" for one output, e.g. { Vibrate: { Value: 12 } } or
// { HwPositionWithDuration: { Value: 80, Duration: 500 } }. The engine's schema requires plain
// numbers; buttplug 4.0.2's TypeScript types declare Value as an array, which the engine rejects.
export const outputCommand = (key: string, value: number, duration?: number): Record<string, { Value: number; Duration?: number }> =>
  ({ [key]: { Value: value, ...(duration !== undefined ? { Duration: duration } : {}) } });

export const mapFeatures = (features: Record<string, DeviceFeature>): Feature[] => Object.values(features)
  .sort((a, b) => a.FeatureIndex - b.FeatureIndex).slice(0, MAX_FEATURES).map((f): Feature => {
    const output: NonNullable<Feature["output"]> = {};
    const input: NonNullable<Feature["input"]> = {};
    for (const [key, spec] of Object.entries(f.Output ?? {})) {
      const name = snake(key);
      if (outputs.has(name)) output[name] = { value: spec.Value, ...(Array.isArray(spec.Duration) ? { duration: spec.Duration } : {}) };
    }
    for (const [key, spec] of Object.entries(f.Input ?? {})) input[snake(key)] = { command: spec.Command, value: Array.isArray(spec.Value[0]) ? spec.Value as unknown as number[][] : [spec.Value] };
    return { index: f.FeatureIndex, description: ((f as DeviceFeature & { FeatureDescription?: string }).FeatureDescription ?? f.FeatureDescriptor ?? "").slice(0, MAX_STRING_LENGTH), ...(Object.keys(output).length ? { output } : {}), ...(Object.keys(input).length ? { input } : {}) };
  });

const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_STRING_LENGTH;
const index = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const CONTROLLER_KEY = /^[0-9a-f]{32}$/i;
const BRIDGE_ID = /^[0-9a-f]{8}$/;
const MAX_APP_URL_LENGTH = 512;
const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};
// The hub description from the dashboard: "" or text of up to 500 code points (server docs/HUB.md).
export const MAX_HUB_DESCRIPTION_LENGTH = 500;
const hubDescription = (v: unknown): v is string => typeof v === "string" && Array.from(v).length <= MAX_HUB_DESCRIPTION_LENGTH;
// A task delivered to this slave (server docs/HUB.md "Tasks"). The server caps the text at 500 code points.
export const MAX_TASK_TEXT_LENGTH = 500;
// "review": the proof photo was sent and the masters are reviewing it; "failed": a master rejected it (punished).
export type TaskStatus = "assigned" | "acknowledged" | "review" | "done" | "failed";
const TASK_STATUSES = new Set<unknown>(["assigned", "acknowledged", "review", "done", "failed"]);
const nullableTime = (v: unknown): boolean => v === null || index(v);
const isTask = (v: unknown): boolean => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const task = v as Record<string, unknown>;
  return text(task.id) && typeof task.text === "string" && task.text.length > 0 &&
    Array.from(task.text).length <= MAX_TASK_TEXT_LENGTH && TASK_STATUSES.has(task.status) &&
    nullableTime(task.assignedAt) && nullableTime(task.due) &&
    // Whether a proof photo is stored, and the review deadline (older servers omit both).
    (task.photo === undefined || typeof task.photo === "boolean") &&
    (task.reviewDeadline === undefined || nullableTime(task.reviewDeadline));
};

export const parseLinkMessage = (raw: unknown): Wire | null => {
  if (typeof raw !== "string" || new TextEncoder().encode(raw).length > MAX_MESSAGE_BYTES) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const m = value as Record<string, unknown>;
  if (!text(m.type)) return null;
  switch (m.type) {
    case "welcome":
      if (m.v !== 1) return null;
      // `bridge` is present only on hub channels.
      if (m.bridge !== undefined && (typeof m.bridge !== "string" || !BRIDGE_ID.test(m.bridge))) return null;
      // `bridgeHttp` (the private cover upload ID) comes with every hub welcome, and with direct welcomes from servers
      // that require a slave profile there too.
      if (m.bridge !== undefined && m.bridgeHttp === undefined) return null;
      if (m.bridgeHttp !== undefined && (typeof m.bridgeHttp !== "string" || !/^[0-9a-f]{64}$/.test(m.bridgeHttp))) return null;
      // `single`: the one slave of a single channel (a hub limited to one slave), which has no group name.
      if (m.single !== undefined && typeof m.single !== "boolean") return null;
      // `name` (the hub name) comes with `bridge`; older servers omit it.
      if (m.name !== undefined && typeof m.name !== "string") return null;
      // `description` (the hub description, may be "") also comes with `bridge`; older servers omit it.
      if (m.description !== undefined && !hubDescription(m.description)) return null;
      break;
    case "hub.name":
      // Sent when the hub's name or description changes; older servers omit `description`.
      if (!text(m.name) || (m.description !== undefined && !hubDescription(m.description))) return null;
      break;
    case "photo.request":
      if (!text(m.request) || !index(m.deadline)) return null;
      break;
    case "photo.timeout":
      if (!text(m.request)) return null;
      break;
    case "verdict":
      if (!text(m.request) || (m.result !== "approved" && m.result !== "rejected")) return null;
      break;
    case "punish":
      if (!index(m.until)) return null;
      break;
    case "task":
      if (!isTask(m.task)) return null;
      break;
    // Chastity lock frames. The lock object itself is checked in lock.ts (parseSlaveLock).
    case "lock":
      if (m.lock !== null && (typeof m.lock !== "object" || Array.isArray(m.lock))) return null;
      if (m.openRequests !== undefined && !index(m.openRequests)) return null;
      break;
    case "lock.verdict":
      // "unlock": a master-proposed full unlock (approved verdicts are followed by lock.unlocked).
      if ((m.kind !== "open" && m.kind !== "extend" && m.kind !== "unlock") || (m.result !== "approved" && m.result !== "rejected")) return null;
      if (m.seconds !== undefined && !index(m.seconds)) return null;
      break;
    case "lock.unlocked":
      if (m.reason !== "timer" && m.reason !== "vote") return null;
      break;
    case "output":
      if (!text(m.id) || !index(m.feature) || !text(m.output) || !outputs.has(m.output) || typeof m.value !== "number" || !Number.isSafeInteger(m.value) || (m.duration !== undefined && !index(m.duration))) return null;
      break;
    case "stop": if (m.id !== undefined && !text(m.id)) return null; break;
    case "input.read": case "input.subscribe": case "input.unsubscribe":
      if (!text(m.id) || !index(m.feature) || !text(m.input) || (m.type === "input.read" && !index(m.req))) return null;
      break;
    case "controller":
      if (typeof m.key !== "string" || !CONTROLLER_KEY.test(m.key)) return null;
      if (m.app !== null && (typeof m.app !== "string" || m.app.length > MAX_APP_URL_LENGTH || !isHttpUrl(m.app))) return null;
      // The server's PUBLIC_URL; absent on older servers.
      if (m.origin !== undefined && m.origin !== null && (typeof m.origin !== "string" || m.origin.length > MAX_APP_URL_LENGTH || !isHttpUrl(m.origin))) return null;
      break;
    case "ping": case "pong": case "scan.start": case "scan.stop": case "punish.end": case "error": case "device.added": break;
    default: return null;
  }
  return m as Wire;
};
