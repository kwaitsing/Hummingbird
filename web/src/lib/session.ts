import { useSyncExternalStore } from "react";

const STORAGE_KEY = "hummingbird.adminToken";

const listeners = new Set<() => void>();
let token: string | null = readStored();
// Why the session ended, shown on the login view. A code, translated there.
export type SessionReason = "" | "expired";
let message: SessionReason = "";

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

// Admin token kept in localStorage. `message` carries a reason code for the login view
// (e.g. "expired") and is cleared on the next successful login.
export const session = {
  getToken: (): string | null => token,
  getMessage: (): SessionReason => message,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  set(next: string): void {
    token = next;
    message = "";
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage unavailable: token lives for this page only */
    }
    emit();
  },
  clear(reason: SessionReason = ""): void {
    token = null;
    message = reason;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
    emit();
  },
};

export function useToken(): string | null {
  return useSyncExternalStore(session.subscribe, session.getToken);
}

export function useSessionMessage(): SessionReason {
  return useSyncExternalStore(session.subscribe, session.getMessage);
}
