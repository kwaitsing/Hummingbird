import { useSyncExternalStore } from "react";

// "<codename>@b<NN>" for this app. The builder (@hummingbird/pwa) replaces the identifier at bundle time.
declare const __APP_VERSION__: string;
export const APP_VERSION: string = __APP_VERSION__;

// Version reported by the paired server, or null until known.
let serverVersion: string | null = null;
const listeners = new Set<() => void>();

export const getServerVersion = (): string | null => serverVersion;

export const setServerVersion = (next: string | null): void => {
  if (next === serverVersion) return;
  serverVersion = next;
  for (const listener of listeners) listener();
};

export const subscribeServerVersion = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useServerVersion = (): string | null =>
  useSyncExternalStore(subscribeServerVersion, getServerVersion, getServerVersion);

// Fetches `{ data: { version } }` from a Hummingbird /healthz URL and stores the version.
// Failures leave the stored value unchanged.
export const loadServerVersion = async (healthzUrl: string): Promise<void> => {
  try {
    const res = await fetch(healthzUrl, { cache: "no-store" });
    if (!res.ok) return;
    const json: unknown = await res.json();
    const version = (json as { data?: { version?: unknown } } | null)?.data?.version;
    if (typeof version === "string" && version) setServerVersion(version);
  } catch {
    // Leave the server version unchanged.
  }
};
