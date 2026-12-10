import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

// True inside the Android (Capacitor) app; false in every browser, including the installed PWA.
export const isNative: boolean = Capacitor.isNativePlatform();

export type NetworkType = "wifi" | "cellular" | "ethernet" | "other" | "none";
export interface NetworkEvent { connected: boolean; type: NetworkType }

// Native foreground service of the Android app (written in Java alongside the Capacitor project).
export interface KeepAlivePlugin {
  start(options: { title: string; text: string; stopLabel?: string }): Promise<void>;
  update(options: { title: string; text: string }): Promise<void>;
  stop(): Promise<void>;
  /** Heads-up notification on the "alerts" channel; skipped while the app is in front (`shown: false`). */
  showAlert(options: { tag: string; title: string; text: string }): Promise<{ shown: boolean }>;
  cancelAlert(options: { tag: string }): Promise<void>;
  sleep(options: { ms: number }): Promise<void>;
  batteryOptimization(): Promise<{ ignoring: boolean }>;
  requestIgnoreBatteryOptimization(): Promise<void>;
  addListener(event: "network", listener: (event: NetworkEvent) => void): Promise<PluginListenerHandle>;
  addListener(event: "stopRequested" | "resume", listener: () => void): Promise<PluginListenerHandle>;
}

export const KeepAlive = registerPlugin<KeepAlivePlugin>("KeepAlive");

// Native volume/camera key interception for Bluetooth shutter remotes (Java: ShutterKeysPlugin).
export interface ShutterKeysPlugin {
  enable(): Promise<void>;
  disable(): Promise<void>;
  addListener(event: "press", listener: () => void): Promise<PluginListenerHandle>;
}

export const ShutterKeys = registerPlugin<ShutterKeysPlugin>("ShutterKeys");

export type Sleep = (ms: number) => Promise<void>;
export const jsSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Chromium throttles timers of a hidden page (screen off), so the app waits on a native timer instead.
// Falls back to a JS timer if the plugin call fails.
export const sleep: Sleep = isNative
  ? (ms) => KeepAlive.sleep({ ms: Math.max(0, Math.round(ms)) }).catch(() => jsSleep(ms))
  : jsSleep;
