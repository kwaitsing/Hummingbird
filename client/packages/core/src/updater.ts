import { useEffect, useRef, useSyncExternalStore } from "react";
import { isBusy } from "./busy";
import {
  activateWaitingWorker,
  checkServiceWorker,
  hasWaitingWorker,
  onControllerChange,
} from "./sw-register";
import { APP_VERSION, getServerVersion, subscribeServerVersion } from "./version";

const CHECK_MS = 30_000;
const PENDING_POLL_MS = 1_000;
// Target of the last automatic reload, e.g. "web:sharon@b02". sessionStorage survives the reload in this tab,
// so a page that still mismatches after reloading for that target does not reload again.
const TARGET_KEY = "hummingbird.reloadTarget";

export interface VersionUpdaterOptions {
  /** Called on each check to refresh the server version, e.g. loadServerVersion(healthzUrl). */
  refreshServer?: () => Promise<void>;
}

let reloadPending = false;
// Set when the user taps Update: reload right away instead of waiting for the page to be hidden.
let userRequested = false;
let serverBaseline: string | null = null;
let warnedKey: string | null = null;

const readTarget = (): string | null => {
  try {
    return sessionStorage.getItem(TARGET_KEY);
  } catch {
    return null;
  }
};

const writeTarget = (value: string | null): void => {
  try {
    if (value === null) sessionStorage.removeItem(TARGET_KEY);
    else sessionStorage.setItem(TARGET_KEY, value);
  } catch {
    // Storage unavailable: the loop guard is lost, updates still apply.
  }
};

// Clears a stored target of this kind once that kind is in sync.
const clearTarget = (kind: "web" | "server"): void => {
  if (readTarget()?.startsWith(`${kind}:`)) writeTarget(null);
};

// Update-ready state for the app bar's Update button.
const readyListeners = new Set<() => void>();
const setReady = (): void => { for (const listener of readyListeners) listener(); };
export const isUpdateReady = (): boolean => reloadPending;
export const useUpdateReady = (): boolean =>
  useSyncExternalStore((listener) => { readyListeners.add(listener); return () => { readyListeners.delete(listener); }; }, isUpdateReady, isUpdateReady);

// Reloads a pending update. Automatic reloads happen only while the page is hidden (another app or tab in front,
// screen off), so an update never blanks the screen the user is looking at; while visible, the Update button
// offers it instead. Never while something is busy, unless the user asked.
const reloadIfSafe = (): void => {
  if (!reloadPending) return;
  if (!userRequested && (!document.hidden || isBusy())) return;
  reloadPending = false;
  location.reload();
};

// Applies a pending update now (the Update button). Activates a waiting service worker first; its takeover reloads.
export const applyUpdate = (): void => {
  userRequested = true;
  if (hasWaitingWorker() && activateWaitingWorker()) return;
  reloadPending = true;
  reloadIfSafe();
};

const requestReload = (key: string): void => {
  if (reloadPending) return;
  if (readTarget() === key) {
    if (warnedKey !== key) {
      warnedKey = key;
      console.warn(`[updater] still on an old build after reloading for ${key}; not reloading again`);
    }
    return;
  }
  writeTarget(key);
  reloadPending = true;
  setReady();
  reloadIfSafe();
};

// Unparseable, non-200 or missing responses are ignored.
const fetchWebVersion = async (): Promise<string | null> => {
  try {
    const res = await fetch("/version.json", { cache: "no-store" });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    const version = (json as { version?: unknown } | null)?.version;
    return typeof version === "string" && version ? version : null;
  } catch {
    return null;
  }
};

const checkWeb = async (): Promise<void> => {
  const latest = await fetchWebVersion();
  if (latest === null) return;
  if (latest === APP_VERSION) {
    clearTarget("web");
    return;
  }
  requestReload(`web:${latest}`);
};

// The first server version seen in this page is the baseline. Only a change from it triggers a reload;
// a mismatch with the app version does not, since they are versioned independently.
const checkServer = (): void => {
  const current = getServerVersion();
  if (current === null) return;
  if (serverBaseline === null) {
    serverBaseline = current;
    clearTarget("server");
    return;
  }
  if (current !== serverBaseline) requestReload(`server:${current}`);
};

const check = async (refreshServer: VersionUpdaterOptions["refreshServer"]): Promise<void> => {
  if (document.hidden) return;
  if (refreshServer) await refreshServer();
  void checkServiceWorker();
  await checkWeb();
};

// Each second: apply a waiting service worker (no reload by itself) and reload a pending update when allowed.
const pollPending = (): void => {
  if (isBusy()) return;
  if (hasWaitingWorker()) activateWaitingWorker();
  reloadIfSafe();
};

// Mount once at the app root. Checks /version.json every 30 s, on tab focus and on reconnect.
// When the web build or the server version changes, reloads while the page is hidden and nothing is busy;
// while visible it only marks the update ready (see UpdateButton).
export const useVersionUpdater = (options: VersionUpdaterOptions = {}): void => {
  const refreshRef = useRef(options.refreshServer);
  refreshRef.current = options.refreshServer;

  useEffect(() => {
    const refresh = () => refreshRef.current;
    checkServer();
    const unsubscribeServer = subscribeServerVersion(checkServer);
    const unsubscribeSw = onControllerChange(() => {
      reloadPending = true;
      setReady();
      reloadIfSafe();
    });
    const onVisible = (): void => {
      if (document.hidden) reloadIfSafe();
      else void check(refresh());
    };
    const onOnline = (): void => void check(refresh());
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    const checkTimer = window.setInterval(() => void check(refresh()), CHECK_MS);
    const pendingTimer = window.setInterval(pollPending, PENDING_POLL_MS);
    void check(refresh());
    return () => {
      unsubscribeServer();
      unsubscribeSw();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.clearInterval(checkTimer);
      window.clearInterval(pendingTimer);
    };
  }, []);
};
