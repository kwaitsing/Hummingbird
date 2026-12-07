import { useSyncExternalStore } from "react";

// Web version baked in at bundle time by build.ts ("<codename>@b<build>").
export const WEB_VERSION: string = __WEB_VERSION__;

// Server version: set from the /api/state poll, or from /healthz before sign-in. Null until first known.
let serverVersion: string | null = null;
const listeners = new Set<() => void>();

export const getServerVersion = (): string | null => serverVersion;

export const subscribeServerVersion = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const setServerVersion = (next: string): void => {
  if (next === serverVersion) return;
  serverVersion = next;
  for (const listener of listeners) listener();
};

export const useServerVersion = (): string | null =>
  useSyncExternalStore(subscribeServerVersion, getServerVersion, getServerVersion);

// Unauthenticated, so it works on the login page. Failures leave the value unset.
export const loadServerVersion = async (): Promise<void> => {
  try {
    const res = await fetch("/healthz", { cache: "no-store" });
    if (!res.ok) return;
    const json: unknown = await res.json();
    const version = (json as { data?: { version?: unknown } } | null)?.data?.version;
    if (typeof version === "string" && version) setServerVersion(version);
  } catch {
    // Leave the server version unset.
  }
};
