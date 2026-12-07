import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "./api";
import { useToken } from "./session";
import type { State } from "./types";
import { setServerVersion } from "./version";

const POLL_MS = 2000;

interface StateValue {
  state: State | null;
  refresh: () => void;
}

const StateContext = createContext<StateValue | null>(null);

// Polls GET /api/state every 2 s while the page is visible. Mounted only inside
// the authenticated layout.
export function StateProvider({ children }: { children: ReactNode }) {
  const token = useToken();
  const [state, setState] = useState<State | null>(null);
  const tickRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!token) {
      setState(null);
      return;
    }

    let alive = true;
    let inFlight = false;
    let timer = 0;

    const tick = async (): Promise<void> => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const next = await api.get<State>("/api/state");
        if (alive) {
          setState(next);
          setServerVersion(next.version);
        }
      } catch {
        // A 401 is handled by the api layer; other failures keep the last good state.
      } finally {
        inFlight = false;
      }
    };

    const start = () => {
      if (timer) return;
      void tick();
      timer = window.setInterval(() => void tick(), POLL_MS);
    };
    const stop = () => {
      window.clearInterval(timer);
      timer = 0;
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    tickRef.current = () => void tick();
    document.addEventListener("visibilitychange", onVisibility);
    onVisibility();

    return () => {
      alive = false;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      tickRef.current = () => {};
    };
  }, [token]);

  const refresh = useCallback(() => tickRef.current(), []);
  const value = useMemo(() => ({ state, refresh }), [state, refresh]);
  return <StateContext.Provider value={value}>{children}</StateContext.Provider>;
}

export function useStateCtx(): StateValue {
  const ctx = useContext(StateContext);
  if (!ctx) throw new Error("useStateCtx must be used inside StateProvider");
  return ctx;
}
