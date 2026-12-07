import { afterEach, describe, expect, test } from "bun:test";
import { makeIterableBytes, patchWebBluetoothRead } from "./webbluetooth-fix";

// Mirrors the engine's untyped `new Uint8Array(dataView)` call, which TypeScript rightly forbids.
const toBytes = (view: DataView) => new Uint8Array(view as unknown as ArrayLike<number>);
const sevenBytes = () => new DataView(new Uint8Array([9, 1, 2, 3, 4, 5, 6, 7, 8]).buffer, 1, 7);

describe("buttplug-wasm 3.0.0 read workaround", () => {
  afterEach(() => { delete (globalThis as Record<string, unknown>).BluetoothRemoteGATTCharacteristic; });

  test("a plain DataView becomes an empty Uint8Array (the engine bug)", () => {
    expect(toBytes(sevenBytes()).length).toBe(0);
  });

  test("an iterable DataView copies its bytes, honouring offset and length", () => {
    const view = makeIterableBytes(sevenBytes());
    expect([...toBytes(view)]).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(view).toBeInstanceOf(DataView);
    expect(view.getUint8(6)).toBe(7);
  });

  test("patches readValue once and keeps `this`", async () => {
    class FakeCharacteristic {
      bytes = sevenBytes();
      async readValue() { return this.bytes; }
    }
    (globalThis as Record<string, unknown>).BluetoothRemoteGATTCharacteristic = FakeCharacteristic;
    patchWebBluetoothRead();
    const patched = FakeCharacteristic.prototype.readValue;
    patchWebBluetoothRead();
    expect(FakeCharacteristic.prototype.readValue).toBe(patched);
    const value = await new FakeCharacteristic().readValue();
    expect(toBytes(value).length).toBe(7);
  });

  test("does nothing without Web Bluetooth", () => {
    expect(() => patchWebBluetoothRead()).not.toThrow();
  });
});
