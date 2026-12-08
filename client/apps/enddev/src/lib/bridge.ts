import type { ButtplugClient, ButtplugClientDevice, InputReading } from "buttplug";
import { patchWebBluetoothRead } from "./webbluetooth-fix";
import { outputCommand, deviceFeatureMetadata, mapFeatures, MAX_DEVICES, snake, type Feature, type Wire } from "./protocol";
import { commandGap, DeviceQueue } from "./device-queue";
import { t, type MessageKey } from "../i18n";
import { en } from "../i18n/en";
import { isNative, sleep } from "../native/platform";
import type { BluetoothShim } from "../native/ble-shim";
import { ToyReconnector } from "./toy-reconnect";

// Output failures are shown here (translated); the same errors on input paths go to the server in English.
class BridgeError extends Error {
  constructor(readonly key: MessageKey) { super(en[key] as string); }
}
export const bridgeErrorText = (error: unknown): string =>
  error instanceof BridgeError ? t(error.key) : error instanceof Error ? error.message : String(error);

// Label of an output kind, e.g. "vibrate" → "Vibrate". Unknown kinds show as sent by the engine.
export const outputLabel = (name: string): string => {
  const key = `output.${name}`;
  return key in en ? t(key as MessageKey) : name;
};

export type Toy = { id: string; name: string; features: Feature[]; levels: Record<string, number>; battery?: number };
const sim = new URLSearchParams(location.search).get("sim") === "1" || sessionStorage.getItem("hummingbird.enddev.sim") === "1";
if (sim) sessionStorage.setItem("hummingbird.enddev.sim", "1");
// The Android app has no Web Bluetooth; native/ble-shim.ts provides navigator.bluetooth there.
export const supported = sim || isNative || "bluetooth" in navigator;
// Longest wait for the engine's "scanningfinished" after a silent scan (scan window plus connect and identify).
const AUTO_SCAN_TIMEOUT_MS = 30_000;
// How long after a manual scan ends a picked toy may take to connect and be identified before "no supported toy".
const NO_TOY_GRACE_MS = 20_000;
// ?debug=1 turns on verbose engine logging (Bluetooth discovery, protocol matching) in the browser console.
const debug = new URLSearchParams(location.search).get("debug") === "1";

export class Bridge {
  toys: Toy[] = [];
  scanRequested = false;
  private client?: ButtplugClient;
  private devices = new Map<string, ButtplugClientDevice>();
  private queues = new Map<string, DeviceQueue>();
  private timer?: ReturnType<typeof setTimeout>;
  private stopGeneration = 0;
  send: (message: Wire) => void = () => {};
  change: () => void = () => {};
  error: (message: string) => void = () => {};
  private scanStartCount = -1;
  // Toys added since start (never decreases); compared against after a scan to detect "nothing was added".
  private addedCount = 0;
  private noToyTimer?: ReturnType<typeof setTimeout>;
  // Android app: toys that dropped out (by engine name, with a count) and are being reconnected silently.
  private lost = new Map<string, number>();
  private shim?: BluetoothShim;
  private autoScan?: Promise<void>;
  private manualScan = false;
  private scanWaiters = new Set<() => void>();
  /** Set by the link: silent toy reconnects run only while paired with a server. */
  reconnectAllowed: () => boolean = () => false;
  private reconnector = new ToyReconnector({
    attempt: () => this.silentScan(),
    missing: () => this.lost.size > 0 && this.shim !== undefined && this.client !== undefined,
    active: () => this.reconnectAllowed(),
    sleep,
  });
  private convert = (device: ButtplugClientDevice): Toy => {
    const features = mapFeatures(deviceFeatureMetadata(device));
    return { id: `${device.name.slice(0, Math.max(0, 127 - String(device.index).length))}#${device.index}`, name: device.name.slice(0, 128), features, levels: {} };
  };
  private add = (device: ButtplugClientDevice) => {
    try { this.addDevice(device); } catch (error) {
      console.error("Toy not added", device.name, error);
      this.error(`${device.name}: ${bridgeErrorText(error)}`);
    }
  };
  private addDevice = (device: ButtplugClientDevice) => {
    if (this.toys.length >= MAX_DEVICES) { this.error(t("tooManyToys")); return; }
    const toy = this.convert(device);
    // A re-reported known toy still means the picked device is connected: cancel the "no supported toy" timer.
    if (this.devices.has(toy.id)) { if (this.noToyTimer) { clearTimeout(this.noToyTimer); this.noToyTimer = undefined; } return; }
    const gap = commandGap(device.name, (device as unknown as { messageTimingGap?: number }).messageTimingGap);
    this.queues.set(toy.id, new DeviceQueue(gap, isNative ? sleep : undefined));
    this.found(toy.name);
    if (debug) console.debug("[Bridge] per-toy command pacing", { name: toy.name, gapMs: gap });
    this.addedCount++;
    if (this.noToyTimer) { clearTimeout(this.noToyTimer); this.noToyTimer = undefined; }
    this.devices.set(toy.id, device); this.toys = [...this.toys, toy]; this.announce(toy); this.change();
    void this.refreshBattery(toy);
  };
  private polling = new Set<Toy>();
  private refreshBattery = async (toy: Toy) => {
    const battery = toy.features.find(f => f.input?.battery?.command.includes("Read"));
    if (sim || !battery || this.polling.has(toy)) return;
    this.polling.add(toy);
    try { await this.handle({ type: "input.read", id: toy.id, feature: battery.index, input: "battery" }); }
    finally { this.polling.delete(toy); }
  };
  refreshBatteries = () => this.toys.forEach(toy => void this.refreshBattery(toy));
  private updateBattery = (toy: Toy, value: number) => {
    if (!this.toys.includes(toy)) return;
    const battery = Number.isInteger(value) && value >= 0 && value <= 100 ? value : undefined;
    if (toy.battery === battery) return;
    toy.battery = battery;
    this.send({ type: "device.battery", id: toy.id, battery: battery ?? null });
    this.change();
  };
  private announce = (toy: Toy) => this.send({ type: "device.add", id: toy.id, name: toy.name, protocol: "buttplug-wasm", features: toy.features, battery: toy.battery ?? null });
  announceAll = () => this.toys.forEach(this.announce);
  initialize = async () => {
    if (sim) {
      const toy: Toy = { id: "Sim Vibe#0", name: "Sim Vibe", features: [{ index: 0, description: "Vibrate 1", output: { vibrate: { value: [0, 20] } } }, { index: 1, description: "Vibrate 2", output: { vibrate: { value: [0, 20] } } }, { index: 2, description: "Battery", input: { battery: { command: ["Read"], value: [[0, 100]] } } }], levels: {}, battery: 87 };
      this.toys = [toy]; this.announce(toy); this.change(); return;
    }
    patchWebBluetoothRead(); // must run before the engine reads any characteristic
    if (isNative) {
      const { installBluetoothShim } = await import("../native/ble-shim");
      const shim = await installBluetoothShim(sleep);
      shim.hooks = {
        error: (reason) => { this.scanStartCount = -1; this.error(t(reason)); },
        cancelled: () => { this.scanStartCount = -1; },
      };
      this.shim = shim;
    }
    const url = "/engine.js";
    const engine = await import(/* webpackIgnore: true */ url) as typeof import("./wasm-entry");
    await engine.ButtplugWasmClientConnector.activateLogging(debug ? "debug" : "info");
    const client = new engine.ButtplugClient("Hummingbird Bridge");
    client.on("deviceadded", this.add);
    client.on("deviceremoved", (device: ButtplugClientDevice) => {
      const id = [...this.devices].find(([, d]) => d.index === device.index)?.[0];
      if (!id) return;
      this.queues.get(id)?.dispose(); this.queues.delete(id);
      const name = this.toys.find((t) => t.id === id)?.name;
      this.devices.delete(id); this.toys = this.toys.filter((t) => t.id !== id); this.send({ type: "device.remove", id }); this.change();
      // Nothing here disconnects toys, so a removal means the toy dropped out (out of range, switched off, Bluetooth hiccup).
      if (this.shim && name !== undefined) { this.lost.set(name, (this.lost.get(name) ?? 0) + 1); this.reconnector.kick(); }
    });
    // The engine reports the end of a scan; if the picked device was not recognised as a toy, nothing was added.
    // The engine sends "scanningfinished" as soon as the chooser returns, before it has connected to and identified
    // the picked device, so "deviceadded" usually follows a few seconds later. Only report a failure if no toy
    // was added within a grace period after the scan ended.
    client.on("scanningfinished", () => {
      if (this.scanStartCount >= 0 && this.toys.length <= this.scanStartCount) {
        const added = this.addedCount;
        clearTimeout(this.noToyTimer);
        this.noToyTimer = setTimeout(() => {
          this.noToyTimer = undefined;
          if (this.addedCount === added) this.error(t("noSupportedToy"));
        }, NO_TOY_GRACE_MS);
      }
      this.scanStartCount = -1;
      for (const waiter of [...this.scanWaiters]) waiter();
    });
    client.on("disconnect", () => {
      this.stopGeneration++;
      this.lost.clear();
      for (const toy of this.toys) this.send({ type: "device.remove", id: toy.id });
      this.devices.clear();
      for (const queue of this.queues.values()) queue.dispose();
      this.queues.clear();
      this.toys = [];
      this.client = undefined;
      this.change();
      this.error(t("engineStopped"));
    });
    client.on("inputreading", (message: { InputReading: InputReading }) => this.reading(message.InputReading));
    await client.connect(new engine.ButtplugWasmClientConnector());
    this.client = client;
    client.devices.forEach(this.add);
  };
  private reading = (reading: InputReading) => {
    const entry = [...this.devices].find(([, d]) => d.index === reading.DeviceIndex);
    if (!entry) return;
    for (const [key, value] of Object.entries(reading.Reading)) {
      const input = snake(key);
      if (input === "battery") {
        const toy = this.toys.find(candidate => candidate.id === entry[0]);
        if (toy) this.updateBattery(toy, value.Value);
      }
      this.send({ type: "input.reading", id: entry[0], feature: reading.FeatureIndex, input, value: [value.Value] });
    }
  };
  finishScan = () => { if (!this.scanRequested) return; clearTimeout(this.timer); this.scanRequested = false; this.send({ type: "scan.finished" }); this.change(); };
  scan = async () => {
    try {
      if (!sim) {
        if (!this.client) throw new Error(t("bluetoothStarting"));
        this.manualScan = true;
        // A silent reconnect scan is running: end it so the chooser can open.
        if (this.autoScan) { this.shim?.cancelPending(); await this.autoScan; }
        this.scanStartCount = this.toys.length;
        await this.client.startScanning();
      }
    } finally { this.manualScan = false; this.finishScan(); }
  };
  // A lost toy came back (under the same engine name).
  private found = (name: string) => {
    const count = this.lost.get(name);
    if (count === undefined) return;
    if (count > 1) this.lost.set(name, count - 1); else this.lost.delete(name);
  };
  /** Retries lost toys again, e.g. after the link came back. */
  reconnectLostToys = () => this.reconnector.kick();
  /** Gives up on lost toys (unpaired). */
  forgetLostToys = () => this.lost.clear();
  // One engine scan whose requestDevice silently picks a remembered toy. No error is shown when nothing is found.
  private silentScan = (): Promise<void> => {
    const client = this.client, shim = this.shim;
    if (!client || !shim || this.manualScan || this.autoScan) return this.autoScan ?? Promise.resolve();
    const run = (async () => {
      let done!: () => void;
      const finished = new Promise<void>((resolve) => { done = resolve; });
      this.scanWaiters.add(done);
      shim.armAutoMode();
      try {
        await client.startScanning();
        await Promise.race([finished, sleep(AUTO_SCAN_TIMEOUT_MS)]);
      } catch (error) {
        if (debug) console.debug("[Bridge] silent reconnect scan failed", error);
      } finally {
        shim.disarmAutoMode();
        this.scanWaiters.delete(done);
      }
    })();
    this.autoScan = run.finally(() => { this.autoScan = undefined; });
    return this.autoScan;
  };
  stop = async (id?: string) => {
    if (debug) console.debug("[Bridge] stop requested", { device: id ?? "all" });
    this.stopGeneration++;
    for (const toy of this.toys) if (!id || toy.id === id) toy.levels = {};
    this.change();
    if (!sim) await Promise.all([...this.devices].filter(([key]) => !id || key === id).map(async ([key, device]) => {
      await this.queues.get(key)?.stop(async () => { await device.stop(); });
    }));
  };
  handle = async (m: Wire) => {
    if (m.type === "scan.start") { this.finishScan(); this.scanRequested = true; this.timer = setTimeout(this.finishScan, 30000); this.change(); return; }
    if (m.type === "scan.stop") { if (this.scanRequested) this.finishScan(); else this.send({ type: "scan.finished" }); return; }
    if (m.type === "stop") { await this.stop(typeof m.id === "string" ? m.id : undefined); return; }
    if (m.type !== "output" && !m.type.startsWith("input.")) return;
    const id = String(m.id), feature = Number(m.feature), toy = this.toys.find((t) => t.id === id), device = this.devices.get(id);
    try {
      const featureInfo = toy?.features.find((f) => f.index === feature);
      if (!toy || !Number.isInteger(feature) || !featureInfo) throw new BridgeError("featureUnavailable");
      if (m.type === "output") {
        const generation = this.stopGeneration;
        const output = String(m.output), value = Number(m.value);
        if (!featureInfo.output?.[output] || !Number.isFinite(value)) throw new BridgeError("unsupportedOutput");
        if (!sim && !device) throw new BridgeError("deviceUnavailable");
        if (device) {
          const key = Object.keys(deviceFeatureMetadata(device)[feature]?.Output ?? {}).find((k) => snake(k) === output);
          if (!key) throw new BridgeError("unsupportedOutput");
          const command = outputCommand(key, value, typeof m.duration === "number" ? m.duration : undefined);
          const sent = await this.queues.get(id)?.submit(`output:${feature}:${output}`, async () => {
            await device.send({ OutputCmd: { DeviceIndex: device.index, FeatureIndex: feature, Id: undefined, Command: command as never } });
          });
          if (!sent) return;
          if (debug) console.debug("[Bridge] engine accepted output; motor operation unconfirmed", { id, feature, output, value });
        }
        if (generation !== this.stopGeneration) return;
        this.lastOutputError = "";
        toy.levels[`${feature}:${output}`] = value; this.change(); return;
      }
      const input = String(m.input); if (!featureInfo.input?.[input]) throw new Error("Unsupported input");
      if (sim) { if (m.type === "input.read") this.send({ type: "input.reading", req: m.req, id, feature, input, value: [87] }); return; }
      if (!device) throw new Error("Device unavailable");
      const raw = deviceFeatureMetadata(device)[feature];
      const key = Object.keys(raw?.Input ?? {}).find((k) => snake(k) === input);
      if (!key) throw new Error("Unsupported input");
      const read = () => device.send({ InputCmd: { DeviceIndex: device.index, FeatureIndex: feature, Type: key as never, Command: (m.type === "input.read" ? "Read" : m.type === "input.subscribe" ? "Subscribe" : "Unsubscribe") as never, Id: undefined } });
      let response: Awaited<ReturnType<typeof read>> | undefined;
      const sent = await this.queues.get(id)?.submit(`input:${feature}:${input}`, async () => { response = await read(); });
      if (!sent || !response) throw new Error("Input request cancelled");
      if (m.type === "input.read") {
        const value = response.InputReading?.Reading[key]?.Value;
        if (value === undefined) throw new Error("No reading");
        if (input === "battery") {
          this.updateBattery(toy, value);
          if (toy.battery !== value) throw new Error("Invalid battery percentage");
        }
        if (m.req !== undefined) this.send({ type: "input.reading", req: m.req, id, feature, input, value: [value] });
      }
    } catch (error) {
      if (m.type.startsWith("input.")) this.send({ type: "input.error", ...(m.req !== undefined ? { req: m.req } : {}), id, message: String(error).slice(0, 128) });
      else {
        console.error("[Bridge] output failed", { id, feature }, error);
        const message = `${toy?.name ?? id}: ${bridgeErrorText(error)}`;
        if (message !== this.lastOutputError) this.error(message);
        this.lastOutputError = message;
      }
    }
  };
  private lastOutputError = "";
}
