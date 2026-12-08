import { parsePairingUrl } from "@hummingbird/core";

// Hummingbird controller protocol v1 (server docs/PROTOCOL.md): one WebSocket per channel at ws(s)://host/control/<key>.
// Values are integers within each output's configured range. No DOM or React here, so it can be unit-tested.

export const PROTOCOL_VERSION = 1;
export const READ_TIMEOUT_MS = 6000;
export const CLOSE_CHANNEL_GONE = 4002;

export interface OutputLimits { value: [number, number]; duration?: [number, number] }
export interface InputLimits { command: string[]; value: [number, number][] }
export interface ControlFeature {
  index: number;
  description?: string;
  output?: Record<string, OutputLimits>;
  input?: Record<string, InputLimits>;
}
export interface ControlDevice {
  index: number;
  name: string;
  /** Hub bridge id, or null on a direct channel. */
  bridge: string | null;
  features: ControlFeature[];
  /** Absent on legacy bridges, null while the slave has no reading. */
  battery?: number | null;
}
export interface Welcome {
  kind: "direct" | "hub";
  controller: string;
  devices: ControlDevice[];
  /** The slaves, in the bridge shape of the hub frames (see hub-state.ts). A single (direct) channel is a hub limited
   * to one slave, so it has them too. */
  bridges?: unknown;
  /** The channel (hub) name set on the server dashboard. Absent when the server did not send one (older servers send it for hubs only). */
  name?: string;
  /** The hub description set on the server dashboard ("" when none). Hub channels only; older servers omit it. */
  description?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isInt = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);
export const isBattery = (value: unknown): value is number | null =>
  value === null || (isInt(value) && value >= 0 && value <= 100);
const isRange = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && isInt(value[0]) && isInt(value[1]) && value[0] <= value[1];

const parseFeature = (value: unknown): ControlFeature | null => {
  if (!isRecord(value) || !isInt(value.index)) return null;
  const feature: ControlFeature = { index: value.index };
  if (typeof value.description === "string") feature.description = value.description;
  if (isRecord(value.output)) {
    const output: Record<string, OutputLimits> = {};
    for (const [type, limits] of Object.entries(value.output)) {
      if (!isRecord(limits) || !isRange(limits.value)) return null;
      output[type] = { value: limits.value, ...(isRange(limits.duration) ? { duration: limits.duration } : {}) };
    }
    feature.output = output;
  }
  if (isRecord(value.input)) {
    const input: Record<string, InputLimits> = {};
    for (const [type, sensor] of Object.entries(value.input)) {
      if (!isRecord(sensor) || !Array.isArray(sensor.command) || !Array.isArray(sensor.value)) return null;
      if (!sensor.value.every(isRange)) return null;
      input[type] = { command: sensor.command.map(String), value: sensor.value as [number, number][] };
    }
    feature.input = input;
  }
  return feature;
};

const parseDevice = (value: unknown): ControlDevice | null => {
  if (!isRecord(value) || !isInt(value.index) || typeof value.name !== "string" || !Array.isArray(value.features)) return null;
  const bridge = value.bridge === null || value.bridge === undefined ? null : typeof value.bridge === "string" ? value.bridge : undefined;
  if (bridge === undefined) return null;
  const features: ControlFeature[] = [];
  for (const entry of value.features) {
    const feature = parseFeature(entry);
    if (!feature) return null;
    features.push(feature);
  }
  return { index: value.index, name: value.name, bridge, features,
    ...(isBattery(value.battery) ? { battery: value.battery } : {}) };
};

export const parseDevices = (value: unknown): ControlDevice[] | null => {
  if (!Array.isArray(value)) return null;
  const devices: ControlDevice[] = [];
  for (const entry of value) {
    const device = parseDevice(entry);
    if (!device) return null;
    devices.push(device);
  }
  return devices;
};

export const parseWelcome = (frame: Record<string, unknown>): Welcome | null => {
  if (frame.type !== "welcome" || frame.v !== PROTOCOL_VERSION) return null;
  if (frame.kind !== "direct" && frame.kind !== "hub") return null;
  if (typeof frame.controller !== "string") return null;
  const devices = parseDevices(frame.devices);
  if (!devices) return null;
  return {
    kind: frame.kind,
    controller: frame.controller,
    devices,
    ...(frame.bridges !== undefined ? { bridges: frame.bridges } : {}),
    ...(typeof frame.name === "string" ? { name: frame.name } : {}),
    ...(frame.kind === "hub" && typeof frame.description === "string" ? { description: frame.description } : {}),
  };
};

// Decodes one text frame into a JSON object, or null.
export const decodeFrame = (raw: unknown): Record<string, unknown> | null => {
  if (typeof raw !== "string") return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
};

/** The canonical ws(s)://host/control/<key> address, also for saved /buttplug links. Null when not a controller pairing. */
export const controlUrl = (serverUrl: string): string | null => {
  const result = parsePairingUrl(serverUrl, "control");
  return result.ok ? result.pairing.url : null;
};

/** http(s) origin of the server, for image paths and /healthz. */
export const httpOrigin = (wsUrl: string): string => {
  const url = new URL(wsUrl);
  return `${url.protocol === "wss:" ? "https:" : "http:"}//${url.host}`;
};

/** Maps a 0..1 level onto an output's configured range. */
export const levelToValue = ([min, max]: [number, number], level: number): number =>
  Math.round(min + Math.max(0, Math.min(1, level)) * (max - min));

/** Battery percentage from a reading and its configured range. */
export const batteryPercent = (value: number, [min, max]: [number, number]): number =>
  max > min ? ((value - min) / (max - min)) * 100 : 0;

// Pending input.read requests, matched by `req`. The server answers each with input.reading or input.error.
export class ReadTracker {
  private next = 1;
  private pending = new Map<number, { resolve: (value: number[]) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  start(send: (req: number) => void, timeoutMs = READ_TIMEOUT_MS): Promise<number[]> {
    const req = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.settle(req, new Error("Input read timeout")), timeoutMs);
      this.pending.set(req, { resolve, reject, timer });
      send(req);
    });
  }

  // Handles input.reading, input.error and errors that echo a req. Returns true when the frame answered a read.
  answer(frame: Record<string, unknown>): boolean {
    if (!isInt(frame.req) || !this.pending.has(frame.req)) return false;
    if (frame.type === "input.reading" && Array.isArray(frame.value) && frame.value.every(isInt)) {
      this.settle(frame.req, frame.value as number[]);
      return true;
    }
    if (frame.type === "input.error" || frame.type === "error") {
      this.settle(frame.req, new Error(typeof frame.message === "string" ? frame.message : "Input error"));
      return true;
    }
    return false;
  }

  failAll(reason: string): void {
    for (const req of [...this.pending.keys()]) this.settle(req, new Error(reason));
  }

  private settle(req: number, outcome: number[] | Error): void {
    const entry = this.pending.get(req);
    if (!entry) return;
    this.pending.delete(req);
    clearTimeout(entry.timer);
    if (outcome instanceof Error) entry.reject(outcome);
    else entry.resolve(outcome);
  }
}
