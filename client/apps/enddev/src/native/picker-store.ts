import { useSyncExternalStore } from "react";

// State of the in-app Bluetooth device chooser (Android app only). ble-shim.ts drives it; DevicePicker.tsx renders it.
export type PickerDevice = { id: string; name: string; rssi?: number };
export type PickerState = { open: boolean; scanning: boolean; devices: PickerDevice[] };

const CLOSED: PickerState = { open: false, scanning: false, devices: [] };
let state: PickerState = CLOSED;
let handlers: { pick: (id: string) => void; cancel: () => void } | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };

export const openPicker = (next: { pick: (id: string) => void; cancel: () => void }) => {
  handlers = next;
  state = { open: true, scanning: true, devices: [] };
  emit();
};

// Adds a device or refreshes its name and signal strength.
export const showDevice = (device: PickerDevice) => {
  if (!state.open) return;
  const index = state.devices.findIndex((d) => d.id === device.id);
  const devices = index < 0 ? [...state.devices, device] : state.devices.map((d, i) => (i === index ? { ...d, ...device } : d));
  state = { ...state, devices };
  emit();
};

export const closePicker = () => {
  handlers = null;
  if (state === CLOSED) return;
  state = CLOSED;
  emit();
};

export const pickDevice = (id: string) => handlers?.pick(id);
export const cancelPicker = () => handlers?.cancel();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const snapshot = () => state;
export const usePicker = (): PickerState => useSyncExternalStore(subscribe, snapshot, snapshot);
