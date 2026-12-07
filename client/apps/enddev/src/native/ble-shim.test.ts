import { expect, test } from "bun:test";
import type { BleService, ScanResult } from "@capacitor-community/bluetooth-le";
import { BluetoothShim, type Ble } from "./ble-shim";
import { cancelPicker, pickDevice } from "./picker-store";

const SERVICE = "5a300001-0023-4bd4-bbd5-a6920e4c5653";
const TX = "5a300002-0023-4bd4-bbd5-a6920e4c5653";
const RX = "5a300003-0023-4bd4-bbd5-a6920e4c5653";

const props = (p: Partial<BleService["characteristics"][number]["properties"]>) =>
  ({ broadcast: false, read: false, write: false, writeWithoutResponse: false, notify: false, indicate: false, authenticatedSignedWrites: false, ...p });

const fakeBle = (adverts: ScanResult[]) => {
  const calls: string[] = [];
  let scan: ((r: ScanResult) => void) | undefined;
  let notify: ((v: DataView) => void) | undefined;
  const disconnects = new Map<string, () => void>();
  const ble: Ble = {
    initialize: async () => { calls.push("initialize"); },
    isEnabled: async () => true,
    requestEnable: async () => {},
    requestLEScan: async (options, callback) => {
      calls.push(`scan:${JSON.stringify(options)}`);
      scan = callback;
      queueMicrotask(() => adverts.forEach((a) => scan?.(a)));
    },
    stopLEScan: async () => { calls.push("stopScan"); scan = undefined; },
    connect: async (id, onDisconnect) => { calls.push(`connect:${id}`); disconnects.set(id, () => onDisconnect?.(id)); },
    disconnect: async (id) => { calls.push(`disconnect:${id}`); },
    getServices: async () => [{ uuid: SERVICE.toUpperCase(), characteristics: [
      { uuid: TX, properties: props({ writeWithoutResponse: true }), descriptors: [] },
      { uuid: RX, properties: props({ write: true, writeWithoutResponse: true, read: true, notify: true }), descriptors: [] },
    ] }],
    requestConnectionPriority: async () => { calls.push("priority"); },
    read: async () => new DataView(new Uint8Array([7, 8]).buffer),
    write: async (_id, _s, c, v) => { calls.push(`write:${c}:${[...new Uint8Array(v.buffer)]}`); },
    writeWithoutResponse: async (_id, _s, c, v) => { calls.push(`wwr:${c}:${[...new Uint8Array(v.buffer)]}`); },
    startNotifications: async (_id, _s, _c, callback) => { notify = callback; },
    stopNotifications: async () => {},
  };
  return { ble, calls, notify: (bytes: number[]) => notify?.(new DataView(new Uint8Array(bytes).buffer)), drop: (id: string) => disconnects.get(id)?.() };
};

const advert = (id: string, name: string): ScanResult => ({ device: { deviceId: id, name }, localName: name, rssi: -55 });
const memoryStorage = () => { const map = new Map<string, string>(); return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) }; };
const never = () => new Promise<void>(() => {});
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("chooser: lists matching devices, resolves the picked one and remembers it", async () => {
  const fake = fakeBle([advert("AA", "LVS-Lush"), advert("BB", "Unrelated")]);
  const storage = memoryStorage();
  const shim = new BluetoothShim({ ble: fake.ble, sleep: never, storage });
  const request = shim.requestDevice({ filters: [{ namePrefix: "LVS-" }] });
  await flush();
  pickDevice("AA");
  const device = await request;
  expect(device.id).toBe("AA");
  expect(device.name).toBe("LVS-Lush");
  expect(shim.remembered()).toEqual([{ id: "AA", name: "LVS-Lush" }]);
  expect(fake.calls).toContain("stopScan");
});

test("chooser: cancel rejects with NotFoundError", async () => {
  const fake = fakeBle([]);
  const shim = new BluetoothShim({ ble: fake.ble, sleep: never });
  let cancelled = false;
  shim.hooks = { cancelled: () => { cancelled = true; } };
  const request = shim.requestDevice({ filters: [{ name: "X" }] });
  await flush();
  cancelPicker();
  const error = await request.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(DOMException);
  expect((error as DOMException).name).toBe("NotFoundError");
  expect(cancelled).toBe(true);
});

test("auto mode: picks a remembered device silently, or fails with NotFoundError", async () => {
  const fake = fakeBle([advert("BB", "LVS-Other"), advert("AA", "LVS-Lush")]);
  const storage = memoryStorage();
  storage.setItem("hummingbird.enddev.bleDevices", JSON.stringify([{ id: "AA", name: "LVS-Lush" }]));
  let wake!: () => void;
  const shim = new BluetoothShim({ ble: fake.ble, sleep: () => new Promise((resolve) => { wake = resolve; }), storage });
  shim.armAutoMode();
  const device = await shim.requestDevice({ filters: [{ namePrefix: "LVS-" }] });
  expect(device.id).toBe("AA");
  // A single remembered name becomes a native scan filter (works with the screen off).
  expect(fake.calls.some((c) => c.startsWith("scan:") && c.includes('"name":"LVS-Lush"'))).toBe(true);

  await device.gatt.connect();
  shim.armAutoMode();
  const none = shim.requestDevice({ filters: [{ namePrefix: "LVS-" }] });
  await flush();
  wake();
  expect(((await none.catch((e: unknown) => e)) as DOMException).name).toBe("NotFoundError");
});

test("GATT: connect, services, write modes, read, notifications and disconnect events", async () => {
  const fake = fakeBle([advert("AA", "LVS-Lush")]);
  const shim = new BluetoothShim({ ble: fake.ble, sleep: never });
  const request = shim.requestDevice({ filters: [{ name: "LVS-Lush" }], optionalServices: [SERVICE] });
  await flush();
  pickDevice("AA");
  const device = await request;
  const server = await device.gatt.connect();
  expect(server).toBe(device.gatt);
  expect(device.gatt.connected).toBe(true);
  expect(fake.calls).toContain("priority");

  const service = await server.getPrimaryService(SERVICE);
  const tx = await service.getCharacteristic(TX);
  const rx = await service.getCharacteristic(RX);
  await tx.writeValue(new Uint8Array([1, 2]));
  await rx.writeValue(new Uint8Array([3]));
  expect(fake.calls).toContain(`wwr:${TX}:1,2`);
  expect(fake.calls).toContain(`write:${RX}:3`);
  await expect(service.getCharacteristic("0000ffff-0000-1000-8000-00805f9b34fb")).rejects.toMatchObject({ name: "NotFoundError" });

  const read = await rx.readValue();
  expect([...new Uint8Array(read as unknown as Iterable<number>)]).toEqual([7, 8]);

  const seen: number[][] = [];
  rx.oncharacteristicvaluechanged = (event) => seen.push([...new Uint8Array(((event.target as typeof rx).value!).buffer)]);
  let listened = 0;
  rx.addEventListener("characteristicvaluechanged", () => listened++);
  await rx.startNotifications();
  fake.notify([4, 5, 6]);
  expect(seen).toEqual([[4, 5, 6]]);
  expect(listened).toBe(1);

  let dropped = 0;
  device.ongattserverdisconnected = () => dropped++;
  device.addEventListener("gattserverdisconnected", () => dropped++);
  fake.drop("AA");
  fake.drop("AA");
  expect(dropped).toBe(2);
  expect(device.gatt.connected).toBe(false);
  await expect(tx.writeValue(new Uint8Array([1]))).rejects.toMatchObject({ name: "NetworkError" });
});
