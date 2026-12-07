// Pure helpers of the Web Bluetooth shim (ble-shim.ts), kept free of Capacitor imports so tests can load them.

export type ScanFilter = { name?: string; namePrefix?: string; services?: Array<string | number> };
export type RequestDeviceOptions = { filters?: ScanFilter[]; optionalServices?: Array<string | number>; acceptAllDevices?: boolean };
export type Advertisement = { name?: string | null; localName?: string | null; uuids?: string[] };

const BASE_UUID_SUFFIX = "-0000-1000-8000-00805f9b34fb";

// Web Bluetooth accepts 16/32-bit aliases as numbers or short hex; the native plugin wants full lowercase 128-bit UUIDs.
export const normalizeUuid = (uuid: string | number): string => {
  if (typeof uuid === "number") return `${uuid.toString(16).padStart(8, "0")}${BASE_UUID_SUFFIX}`;
  const value = uuid.trim().toLowerCase();
  if (/^[0-9a-f]{4}$/.test(value)) return `0000${value}${BASE_UUID_SUFFIX}`;
  if (/^[0-9a-f]{8}$/.test(value)) return `${value}${BASE_UUID_SUFFIX}`;
  if (/^0x[0-9a-f]{1,8}$/.test(value)) return normalizeUuid(Number.parseInt(value.slice(2), 16));
  return value;
};

// One filter matches when every key it sets matches (Web Bluetooth semantics). A filter with none of the
// supported keys (name, namePrefix, services) never matches.
export const matchesFilter = (filter: ScanFilter, ad: Advertisement): boolean => {
  const names = [ad.localName, ad.name].filter((n): n is string => typeof n === "string" && n.length > 0);
  let checked = false;
  if (filter.name !== undefined) {
    checked = true;
    if (!names.includes(filter.name)) return false;
  }
  if (filter.namePrefix !== undefined) {
    checked = true;
    if (!filter.namePrefix || !names.some((n) => n.startsWith(filter.namePrefix!))) return false;
  }
  if (filter.services !== undefined && filter.services.length) {
    checked = true;
    const advertised = new Set((ad.uuids ?? []).map(normalizeUuid));
    if (!filter.services.every((s) => advertised.has(normalizeUuid(s)))) return false;
  }
  return checked;
};

// A device is offered when it matches ANY filter, or always with acceptAllDevices.
export const matchesOptions = (options: RequestDeviceOptions, ad: Advertisement): boolean =>
  options.acceptAllDevices === true || (options.filters ?? []).some((f) => matchesFilter(f, ad));

export type WriteMode = "write" | "writeWithoutResponse";
type WriteProperties = { write?: boolean; writeWithoutResponse?: boolean };

// Mirrors Chromium's writeValue(): with response when the characteristic allows it, otherwise without.
export const writeMode = (properties: WriteProperties | undefined): WriteMode =>
  !properties?.write && properties?.writeWithoutResponse ? "writeWithoutResponse" : "write";

// Copies any BufferSource into a DataView over its own ArrayBuffer (byteOffset 0). The engine builds
// `new Uint8Array(value.buffer, 0)` from notification values, so the buffer must hold exactly the bytes.
export const toOwnDataView = (data: BufferSource | DataView): DataView => {
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
  return new DataView(bytes.slice().buffer);
};

// Remembered toys for silent reconnects: most recent first, at most MAX_REMEMBERED.
export type RememberedDevice = { id: string; name: string };
export const MAX_REMEMBERED = 8;
export const rememberDevice = (list: RememberedDevice[], device: RememberedDevice): RememberedDevice[] =>
  [device, ...list.filter((d) => d.id !== device.id)].slice(0, MAX_REMEMBERED);

// Auto mode: the first remembered device (in remembered order) that was seen, matches the filters and is not connected.
export const pickRemembered = (
  remembered: RememberedDevice[],
  seen: ReadonlyMap<string, Advertisement>,
  options: RequestDeviceOptions,
  connected: ReadonlySet<string>,
): string | null => {
  for (const device of remembered) {
    const ad = seen.get(device.id);
    if (ad && !connected.has(device.id) && matchesOptions(options, ad)) return device.id;
  }
  return null;
};
