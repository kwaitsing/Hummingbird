import { useEffect } from "react";

export interface WakeLock {
  /** Requests a screen wake lock and keeps re-requesting it after the tab becomes visible again. */
  acquire: () => Promise<void>;
  /** Releases the lock and stops re-requesting. */
  release: () => Promise<void>;
  isHeld: () => boolean;
}

// Screen wake lock with re-acquire on visibilitychange. A no-op where the API is missing.
export const createWakeLock = (): WakeLock => {
  let wanted = false;
  let sentinel: WakeLockSentinel | null = null;

  const request = async (): Promise<void> => {
    if (sentinel !== null || document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
    try {
      const next = await navigator.wakeLock.request("screen");
      // release() may have run while the request was pending.
      if (!wanted) {
        await next.release();
        return;
      }
      sentinel = next;
      next.addEventListener("release", () => {
        if (sentinel === next) sentinel = null;
      });
    } catch (err) {
      console.warn("[wakelock] request failed", err);
    }
  };

  const onVisibility = (): void => {
    if (wanted) void request();
  };

  return {
    acquire: async () => {
      if (wanted) return;
      wanted = true;
      document.addEventListener("visibilitychange", onVisibility);
      await request();
    },
    release: async () => {
      wanted = false;
      document.removeEventListener("visibilitychange", onVisibility);
      const current = sentinel;
      sentinel = null;
      await current?.release().catch(() => undefined);
    },
    isHeld: () => sentinel !== null,
  };
};

// Keeps the screen on while `active` is true.
export const useWakeLock = (active: boolean): void => {
  useEffect(() => {
    if (!active) return;
    const lock = createWakeLock();
    void lock.acquire();
    return () => {
      void lock.release();
    };
  }, [active]);
};
