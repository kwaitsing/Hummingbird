import { useEffect } from "react";
import { session } from "./session";
import { WEB_VERSION, getServerVersion, loadServerVersion, subscribeServerVersion } from "./version";

// Reloads the page when a new web build or a redeployed server is detected. Nothing is shown to the user.
const CHECK_MS = 30_000;
const PENDING_POLL_MS = 1_000;
// Target of the last automatic reload, e.g. "web:sharon@b02". sessionStorage survives the reload in this tab,
// so a page that still mismatches after reloading for that target does not reload again.
const TARGET_KEY = "hummingbird.reloadTarget";

let pendingKey: string | null = null;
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

const dialogOpen = (): boolean => document.querySelector("dialog[open]") !== null;

// Reloads a pending update once no dialog is open.
const reloadIfSafe = (): void => {
  if (pendingKey === null || dialogOpen()) return;
  pendingKey = null;
  location.reload();
};

const requestReload = (key: string): void => {
  if (pendingKey !== null) return;
  if (readTarget() === key) {
    if (warnedKey !== key) {
      warnedKey = key;
      console.warn(`[updater] still on an old build after reloading for ${key}; not reloading again`);
    }
    return;
  }
  writeTarget(key);
  pendingKey = key;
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
  if (latest === WEB_VERSION) {
    clearTarget("web");
    return;
  }
  requestReload(`web:${latest}`);
};

// The first server version seen in this page is the baseline. Only a change from it triggers a reload;
// a mismatch with the web version does not, since they are versioned independently.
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

const check = async (): Promise<void> => {
  if (document.hidden) return;
  if (session.getToken() === null) void loadServerVersion();
  await checkWeb();
};

// Mounted once at the app root.
export const useVersionUpdater = (): void => {
  useEffect(() => {
    checkServer();
    const unsubscribe = subscribeServerVersion(checkServer);
    const onVisible = (): void => {
      if (!document.hidden) void check();
    };
    const onOnline = (): void => void check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    const checkTimer = window.setInterval(() => void check(), CHECK_MS);
    const pendingTimer = window.setInterval(reloadIfSafe, PENDING_POLL_MS);
    void check();
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.clearInterval(checkTimer);
      window.clearInterval(pendingTimer);
    };
  }, []);
};
