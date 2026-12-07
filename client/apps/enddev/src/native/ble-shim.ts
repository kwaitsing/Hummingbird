// navigator.bluetooth for the Android app. Android's WebView has no Web Bluetooth, so the Buttplug engine
// (public/engine.js) talks to this shim, which forwards to @capacitor-community/bluetooth-le.
//
// It covers what the engine's wasm-bindgen glue calls (grep "__wbg_" in dist/engine.js):
//   navigator.bluetooth.requestDevice({ filters: [{ name } | { namePrefix }], optionalServices })
//   device.id, device.name, device.gatt, device.ongattserverdisconnected = handler
//   gatt.connect() → server, server.getPrimaryService(uuid), service.getCharacteristic(uuid)
//   characteristic.writeValue(bytes), readValue() → iterable DataView, startNotifications(),
//   characteristic.oncharacteristicvaluechanged = handler, event.target.value (a DataView)
// plus the rest of the commonly used surface (gatt.connected, disconnect(), addEventListener, services filters,
// writeValueWithResponse / WithoutResponse, stopNotifications, getPrimaryServices, getCharacteristics).
//
// requestDevice shows an in-app chooser (DevicePicker.tsx). In "auto mode" (armAutoMode) the next
// requestDevice instead picks a previously chosen toy silently, which is how lost toys are reconnected.

import type { BleClientInterface, BleService, ScanResult } from "@capacitor-community/bluetooth-le";
import { makeIterableBytes } from "../lib/webbluetooth-fix";
import {
  matchesOptions,
  normalizeUuid,
  pickRemembered,
  rememberDevice,
  toOwnDataView,
  writeMode,
  type Advertisement,
  type RememberedDevice,
  type RequestDeviceOptions,
} from "./ble-filter";
import { closePicker, openPicker, showDevice } from "./picker-store";

export type Ble = Pick<BleClientInterface,
  "initialize" | "isEnabled" | "requestEnable" | "requestLEScan" | "stopLEScan" | "connect" | "disconnect" | "getServices"
  | "requestConnectionPriority" | "read" | "write" | "writeWithoutResponse" | "startNotifications" | "stopNotifications">;

export type ShimHooks = {
  /** A user-visible failure of a manual requestDevice (Bluetooth off, permission denied). */
  error?: (reason: "bluetoothOff" | "bluetoothDenied") => void;
  /** The user dismissed the chooser. */
  cancelled?: () => void;
};

export type ShimOptions = {
  ble: Ble;
  sleep: (ms: number) => Promise<void>;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  pickerTimeoutMs?: number;
  autoScanMs?: number;
};

const STORAGE_KEY = "hummingbird.enddev.bleDevices";
const CONNECTION_PRIORITY_HIGH = 1;
const SCAN_MODE_LOW_LATENCY = 2;

const notFound = (message: string) => new DOMException(message, "NotFoundError");
const networkError = (message: string) => new DOMException(message, "NetworkError");
const notSupported = (message: string) => new DOMException(message, "NotSupportedError");

type Listener = EventListenerOrEventListenerObject;

// Event target that also calls the matching `on<type>` property, like the DOM does.
class HandlerTarget extends EventTarget {
  protected wire(type: string, handler: () => ((event: Event) => unknown) | null) {
    super.addEventListener(type, (event) => { void handler()?.call(this, event); });
  }
  // Keep the DOM signatures so the engine (or anyone) can pass objects with handleEvent too.
  override addEventListener(type: string, listener: Listener | null, options?: boolean | AddEventListenerOptions) { super.addEventListener(type, listener, options); }
  override removeEventListener(type: string, listener: Listener | null, options?: boolean | EventListenerOptions) { super.removeEventListener(type, listener, options); }
}

export class ShimCharacteristic extends HandlerTarget {
  value: DataView | null = null;
  oncharacteristicvaluechanged: ((event: Event) => unknown) | null = null;
  private notifying = false;
  constructor(readonly service: ShimService, readonly uuid: string, readonly properties: BleService["characteristics"][number]["properties"], private shim: BluetoothShim) {
    super();
    this.wire("characteristicvaluechanged", () => this.oncharacteristicvaluechanged);
  }
  private get address() { return [this.service.device.id, this.service.uuid, this.uuid] as const; }
  private assertConnected() { if (!this.service.device.gatt.connected) throw networkError("GATT Server is disconnected."); }

  readValue = async (): Promise<DataView> => {
    this.assertConnected();
    const value = makeIterableBytes(toOwnDataView(await this.shim.ble.read(...this.address)));
    this.value = value;
    return value;
  };
  private write = async (data: BufferSource, mode: "write" | "writeWithoutResponse") => {
    this.assertConnected();
    await this.shim.ble[mode](...this.address, toOwnDataView(data));
  };
  writeValue = (data: BufferSource) => this.write(data, writeMode(this.properties));
  writeValueWithResponse = (data: BufferSource) => this.write(data, "write");
  writeValueWithoutResponse = (data: BufferSource) => this.write(data, "writeWithoutResponse");

  startNotifications = async (): Promise<this> => {
    this.assertConnected();
    if (this.notifying) return this;
    await this.shim.ble.startNotifications(...this.address, (value) => {
      this.value = makeIterableBytes(toOwnDataView(value));
      this.dispatchEvent(new Event("characteristicvaluechanged"));
    });
    this.notifying = true;
    return this;
  };
  stopNotifications = async (): Promise<this> => {
    if (!this.notifying) return this;
    this.notifying = false;
    if (this.service.device.gatt.connected) await this.shim.ble.stopNotifications(...this.address);
    return this;
  };
  /** @internal The link dropped; native notifications are gone with it. */
  reset() { this.notifying = false; }
}

export class ShimService {
  readonly isPrimary = true;
  private characteristics: ShimCharacteristic[];
  constructor(readonly device: ShimDevice, readonly uuid: string, raw: BleService, shim: BluetoothShim) {
    this.characteristics = raw.characteristics.map((c) => new ShimCharacteristic(this, normalizeUuid(c.uuid), c.properties, shim));
  }
  getCharacteristic = async (uuid: string | number): Promise<ShimCharacteristic> => {
    const wanted = normalizeUuid(uuid);
    const found = this.characteristics.find((c) => c.uuid === wanted);
    if (!found) throw notFound(`No Characteristics matching UUID ${wanted} found in Service.`);
    return found;
  };
  getCharacteristics = async (uuid?: string | number): Promise<ShimCharacteristic[]> => {
    const list = uuid === undefined ? this.characteristics : this.characteristics.filter((c) => c.uuid === normalizeUuid(uuid));
    if (!list.length) throw notFound("No Characteristics found in Service.");
    return list;
  };
  /** @internal */
  all() { return this.characteristics; }
}

export class ShimGattServer {
  connected = false;
  private services: ShimService[] = [];
  private connecting?: Promise<this>;
  constructor(readonly device: ShimDevice, private shim: BluetoothShim) {}

  connect = (): Promise<this> => {
    if (this.connected) return Promise.resolve(this);
    this.connecting ??= this.open().finally(() => { this.connecting = undefined; });
    return this.connecting;
  };
  private open = async (): Promise<this> => {
    const { ble } = this.shim;
    const id = this.device.id;
    await ble.connect(id, () => this.lost());
    try {
      const raw = await ble.getServices(id);
      this.services = raw.map((s) => new ShimService(this.device, normalizeUuid(s.uuid), s, this.shim));
    } catch (error) {
      await ble.disconnect(id).catch(() => undefined);
      throw networkError(`Service discovery failed: ${String(error)}`);
    }
    this.connected = true;
    this.shim.connected.add(id);
    // Lower latency for motor commands; some phones refuse, which is harmless.
    void ble.requestConnectionPriority(id, CONNECTION_PRIORITY_HIGH).catch(() => undefined);
    return this;
  };
  disconnect = () => {
    if (!this.connected) return;
    void this.shim.ble.disconnect(this.device.id).catch(() => undefined).finally(() => this.lost());
  };
  getPrimaryService = async (uuid: string | number): Promise<ShimService> => {
    if (!this.connected) throw networkError("GATT Server is disconnected.");
    const wanted = normalizeUuid(uuid);
    const found = this.services.find((s) => s.uuid === wanted);
    if (!found) throw notFound(`No Services matching UUID ${wanted} found in Device.`);
    return found;
  };
  getPrimaryServices = async (uuid?: string | number): Promise<ShimService[]> => {
    if (!this.connected) throw networkError("GATT Server is disconnected.");
    const list = uuid === undefined ? this.services : this.services.filter((s) => s.uuid === normalizeUuid(uuid));
    if (!list.length) throw notFound("No Services found in Device.");
    return list;
  };
  // Called by the native disconnect callback and by disconnect(); fires once per connection.
  private lost = () => {
    if (!this.connected) return;
    this.connected = false;
    this.shim.connected.delete(this.device.id);
    for (const service of this.services) for (const c of service.all()) c.reset();
    this.device.dispatchEvent(new Event("gattserverdisconnected"));
  };
}

export class ShimDevice extends HandlerTarget {
  readonly gatt: ShimGattServer;
  ongattserverdisconnected: ((event: Event) => unknown) | null = null;
  constructor(readonly id: string, readonly name: string | undefined, shim: BluetoothShim) {
    super();
    this.gatt = new ShimGattServer(this, shim);
    this.wire("gattserverdisconnected", () => this.ongattserverdisconnected);
  }
  // Chromium API surface the engine does not use; present so feature checks behave.
  watchAdvertisements = async () => { throw notSupported("watchAdvertisements is not supported."); };
  forget = async () => { this.gatt.disconnect(); };
}

type Pending = { reject: (error: unknown) => void };

export class BluetoothShim extends EventTarget {
  /** @internal Ids with an open GATT connection. */
  readonly connected = new Set<string>();
  readonly ble: Ble;
  hooks: ShimHooks = {};
  private sleep: (ms: number) => Promise<void>;
  private storage: Pick<Storage, "getItem" | "setItem"> | null;
  private pickerTimeoutMs: number;
  private autoScanMs: number;
  private devices = new Map<string, ShimDevice>();
  private ready?: Promise<void>;
  private auto = false;
  private pending?: Pending;

  constructor(options: ShimOptions) {
    super();
    this.ble = options.ble;
    this.sleep = options.sleep;
    this.storage = options.storage ?? null;
    this.pickerTimeoutMs = options.pickerTimeoutMs ?? 60_000;
    this.autoScanMs = options.autoScanMs ?? 10_000;
  }

  getAvailability = async (): Promise<boolean> => {
    try { await this.initialize(); return await this.ble.isEnabled(); } catch { return false; }
  };
  getDevices = async (): Promise<ShimDevice[]> => [...this.devices.values()];

  // Toys picked before, most recent first.
  remembered = (): RememberedDevice[] => {
    try {
      const parsed: unknown = JSON.parse(this.storage?.getItem(STORAGE_KEY) ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((d): d is RememberedDevice => typeof d?.id === "string" && typeof d?.name === "string") : [];
    } catch { return []; }
  };
  private remember = (device: RememberedDevice) => {
    try { this.storage?.setItem(STORAGE_KEY, JSON.stringify(rememberDevice(this.remembered(), device))); } catch { /* best effort */ }
  };

  /** The next requestDevice silently picks a remembered toy, or fails with NotFoundError. */
  armAutoMode = () => { this.auto = true; };
  disarmAutoMode = () => { this.auto = false; };
  /** Ends an in-flight requestDevice (chooser or auto scan) with NotFoundError. */
  cancelPending = () => { this.pending?.reject(notFound("User cancelled the requestDevice() chooser.")); };

  private initialize = (): Promise<void> => {
    this.ready ??= (async () => {
      await this.ble.initialize({ androidNeverForLocation: true });
      // A WebView reload keeps the plugin's GATT links; connected toys stop advertising, so drop stale ones.
      await Promise.all(this.remembered().map((d) => this.ble.disconnect(d.id).catch(() => undefined)));
    })().catch((error: unknown) => { this.ready = undefined; throw error; });
    return this.ready;
  };

  // Permission prompt (initialize) and the "turn on Bluetooth" prompt. Manual requests report failures to the user.
  private prepare = async (manual: boolean) => {
    try { await this.initialize(); } catch (error) {
      if (manual) this.hooks.error?.("bluetoothDenied");
      throw notFound(`Bluetooth permission denied: ${String(error)}`);
    }
    if (await this.ble.isEnabled()) return;
    if (manual) {
      try { await this.ble.requestEnable(); } catch { /* declined */ }
      if (await this.ble.isEnabled()) return;
      this.hooks.error?.("bluetoothOff");
    }
    throw notFound("Bluetooth adapter not available.");
  };

  requestDevice = async (options: RequestDeviceOptions = {}): Promise<ShimDevice> => {
    if (!options.acceptAllDevices && !options.filters?.length) throw new TypeError("Either 'filters' should be present or 'acceptAllDevices' should be true.");
    const auto = this.auto;
    this.auto = false;
    this.cancelPending();
    await this.prepare(!auto);
    const seen = new Map<string, Advertisement>();
    let settled = false;
    let finish!: (id: string | null, error?: unknown) => void;
    const picked = new Promise<string>((resolve, reject) => {
      finish = (id, error) => {
        if (settled) return;
        settled = true;
        if (id) resolve(id);
        else reject(error ?? notFound("No device selected."));
      };
    });
    const pending: Pending = { reject: (error) => finish(null, error) };
    this.pending = pending;
    const remembered = auto ? this.remembered() : [];
    if (auto && !remembered.length) { this.pending = undefined; throw notFound("No remembered device."); }

    const onResult = (result: ScanResult) => {
      if (settled) return;
      const ad: Advertisement = { name: result.device.name, localName: result.localName, uuids: result.uuids ?? result.device.uuids };
      if (!matchesOptions(options, ad)) return;
      seen.set(result.device.deviceId, ad);
      if (auto) {
        const id = pickRemembered(remembered, seen, options, this.connected);
        if (id) finish(id);
      } else {
        showDevice({ id: result.device.deviceId, name: ad.localName || ad.name || result.device.deviceId, rssi: result.rssi });
      }
    };

    // Android drops unfiltered scans while the screen is off; a single remembered name becomes a native filter.
    const names = new Set(remembered.filter((d) => !this.connected.has(d.id) && d.name).map((d) => d.name));
    const scanOptions = { allowDuplicates: false, scanMode: SCAN_MODE_LOW_LATENCY, ...(auto && names.size === 1 ? { name: [...names][0] } : {}) };
    if (!auto) openPicker({ pick: (id) => finish(id), cancel: () => { this.hooks.cancelled?.(); finish(null, notFound("User cancelled the requestDevice() chooser.")); } });
    try {
      await this.ble.requestLEScan(scanOptions, onResult);
    } catch (error) {
      if (!auto) closePicker();
      finish(null, notFound(`Bluetooth scan failed: ${String(error)}`));
    }
    const window = auto ? this.autoScanMs : this.pickerTimeoutMs;
    void this.sleep(window).then(() => finish(null, notFound(auto ? "No remembered device found." : "No device selected.")));
    try {
      const id = await picked;
      const ad = seen.get(id);
      const name = ad?.localName || ad?.name || undefined;
      // A connected device keeps its object (and the engine's handlers); otherwise start fresh.
      let device = this.devices.get(id);
      if (!device?.gatt.connected) {
        device = new ShimDevice(id, name, this);
        this.devices.set(id, device);
      }
      this.remember({ id, name: name ?? device.name ?? "" });
      return device;
    } finally {
      if (this.pending === pending) this.pending = undefined;
      if (!auto) closePicker();
      await this.ble.stopLEScan().catch(() => undefined);
    }
  };
}

let installed: BluetoothShim | null = null;
export const bluetoothShim = (): BluetoothShim | null => installed;

// Installs navigator.bluetooth. Call before the engine loads. Android app only.
export const installBluetoothShim = async (sleep: (ms: number) => Promise<void>): Promise<BluetoothShim> => {
  if (installed) return installed;
  const { BleClient } = await import("@capacitor-community/bluetooth-le");
  let storage: Storage | null = null;
  try { storage = localStorage; } catch { /* unavailable */ }
  const shim = new BluetoothShim({ ble: BleClient, sleep, storage });
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: shim });
  installed = shim;
  return shim;
};
