import { expect, test } from "bun:test";
import { matchesFilter, matchesOptions, normalizeUuid, pickRemembered, rememberDevice, toOwnDataView, writeMode, MAX_REMEMBERED } from "./ble-filter";

const LOVENSE = "5a300001-0023-4bd4-bbd5-a6920e4c5653";

test("UUIDs are normalised to full lowercase 128-bit form", () => {
  expect(normalizeUuid(0x180f)).toBe("0000180f-0000-1000-8000-00805f9b34fb");
  expect(normalizeUuid("180F")).toBe("0000180f-0000-1000-8000-00805f9b34fb");
  expect(normalizeUuid("0x2a19")).toBe("00002a19-0000-1000-8000-00805f9b34fb");
  expect(normalizeUuid(LOVENSE.toUpperCase())).toBe(LOVENSE);
});

test("name, namePrefix and services filters follow Web Bluetooth semantics", () => {
  const ad = { name: "LVS-Lush3", localName: "LVS-Lush3", uuids: [LOVENSE] };
  expect(matchesFilter({ name: "LVS-Lush3" }, ad)).toBe(true);
  expect(matchesFilter({ name: "LVS-Lush" }, ad)).toBe(false);
  expect(matchesFilter({ namePrefix: "LVS-" }, ad)).toBe(true);
  expect(matchesFilter({ namePrefix: "J-" }, ad)).toBe(false);
  expect(matchesFilter({ services: [LOVENSE.toUpperCase()] }, ad)).toBe(true);
  expect(matchesFilter({ services: [0x180f] }, ad)).toBe(false);
  // Every key of one filter must match.
  expect(matchesFilter({ namePrefix: "LVS-", services: [0x180f] }, ad)).toBe(false);
  // A filter with no supported key matches nothing; an empty prefix matches nothing.
  expect(matchesFilter({}, ad)).toBe(false);
  expect(matchesFilter({ namePrefix: "" }, ad)).toBe(false);
  // The advertised local name or the cached device name may match.
  expect(matchesFilter({ name: "Cached" }, { name: "Cached", localName: "Other" })).toBe(true);
  expect(matchesFilter({ name: "X" }, { name: null, localName: null })).toBe(false);
});

test("a device is offered when any filter matches", () => {
  const options = { filters: [{ name: "Nope" }, { namePrefix: "WeVibe" }] };
  expect(matchesOptions(options, { name: "WeVibe Sync" })).toBe(true);
  expect(matchesOptions(options, { name: "Other" })).toBe(false);
  expect(matchesOptions({ acceptAllDevices: true }, { name: "Other" })).toBe(true);
  expect(matchesOptions({}, { name: "Other" })).toBe(false);
});

test("writeValue picks with-response unless only without-response is supported", () => {
  expect(writeMode({ write: true, writeWithoutResponse: true })).toBe("write");
  expect(writeMode({ write: true, writeWithoutResponse: false })).toBe("write");
  expect(writeMode({ write: false, writeWithoutResponse: true })).toBe("writeWithoutResponse");
  expect(writeMode({ write: false, writeWithoutResponse: false })).toBe("write");
  expect(writeMode(undefined)).toBe("write");
});

test("values are copied into a DataView that owns exactly its bytes", () => {
  const backing = new Uint8Array([9, 1, 2, 3, 9]);
  const view = toOwnDataView(new DataView(backing.buffer, 1, 3));
  expect(view.byteOffset).toBe(0);
  expect([...new Uint8Array(view.buffer)]).toEqual([1, 2, 3]);
  expect([...new Uint8Array(toOwnDataView(new Uint8Array([4, 5]).buffer).buffer)]).toEqual([4, 5]);
});

test("remembered devices: most recent first, deduplicated, bounded", () => {
  let list = rememberDevice([], { id: "a", name: "A" });
  list = rememberDevice(list, { id: "b", name: "B" });
  list = rememberDevice(list, { id: "a", name: "A2" });
  expect(list).toEqual([{ id: "a", name: "A2" }, { id: "b", name: "B" }]);
  for (let i = 0; i < 20; i++) list = rememberDevice(list, { id: `x${i}`, name: "X" });
  expect(list.length).toBe(MAX_REMEMBERED);
});

test("auto mode picks the first remembered, seen, matching and unconnected device", () => {
  const remembered = [{ id: "a", name: "LVS-A" }, { id: "b", name: "LVS-B" }, { id: "c", name: "Other" }];
  const options = { filters: [{ namePrefix: "LVS-" }] };
  const seen = new Map([["b", { name: "LVS-B" }], ["a", { name: "LVS-A" }], ["c", { name: "Other" }], ["z", { name: "LVS-Z" }]]);
  expect(pickRemembered(remembered, seen, options, new Set())).toBe("a");
  expect(pickRemembered(remembered, seen, options, new Set(["a"]))).toBe("b");
  expect(pickRemembered(remembered, seen, options, new Set(["a", "b"]))).toBeNull();
  expect(pickRemembered(remembered, new Map([["z", { name: "LVS-Z" }]]), options, new Set())).toBeNull();
});
