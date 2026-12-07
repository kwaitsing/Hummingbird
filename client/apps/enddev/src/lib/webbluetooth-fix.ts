// Workaround for a bug in buttplug-wasm 3.0.0 (the latest on npm).
//
// Its WebBluetooth read path does `new Uint8Array(dataView)` on the value from
// characteristic.readValue(). A DataView is not array-like, so that array is empty,
// the following copy asserts `left == right` (0 vs. the real length) and the wasm
// engine panics. Toys whose protocol reads a characteristic during identification
// (e.g. the Device Information PnP ID) then never appear.
//
// Upstream fixed it in buttplug-wasm 3.0.2 (crates/buttplug_server_hwmgr_webbluetooth,
// webbluetooth_hardware.rs), which is not published yet. Remove this file once the
// bridge depends on a fixed release.
//
// Fix: give the returned DataView an iterator over its bytes. `new Uint8Array(x)` uses
// x[Symbol.iterator] when present, so it copies the right bytes (honouring byteOffset
// and byteLength), while the value stays a real DataView for every other caller.

export const makeIterableBytes = (view: DataView): DataView => {
  if (Symbol.iterator in view) return view;
  Object.defineProperty(view, Symbol.iterator, {
    configurable: true,
    // A generator needs the function* form; there is no arrow generator.
    value: function* bytes() {
      for (let index = 0; index < view.byteLength; index++) yield view.getUint8(index);
    },
  });
  return view;
};

type Characteristic = { readValue: () => Promise<DataView> };
const PATCHED = Symbol.for("hummingbird.webbluetooth.readValue");

// Patches BluetoothRemoteGATTCharacteristic.prototype.readValue once. No-op without Web Bluetooth.
export const patchWebBluetoothRead = (): void => {
  const ctor = (globalThis as { BluetoothRemoteGATTCharacteristic?: { prototype: Characteristic & { [PATCHED]?: true } } })
    .BluetoothRemoteGATTCharacteristic;
  const prototype = ctor?.prototype;
  if (!prototype || prototype[PATCHED]) return;
  const original = prototype.readValue;
  // `this` must be the characteristic, so this wrapper is a method, not an arrow function.
  prototype.readValue = async function readValue(this: Characteristic) {
    return makeIterableBytes(await original.call(this));
  };
  prototype[PATCHED] = true;
};
