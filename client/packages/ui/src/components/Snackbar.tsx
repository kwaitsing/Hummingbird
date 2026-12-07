import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "../cx";

export type ToastFn = (message: string) => void;

const ToastContext = createContext<ToastFn>(() => {});

const VISIBLE_MS = 2600;

// Mounts the toast host. Place it inside the router root.
export const SnackbarProvider = ({ children }: { children: ReactNode }) => {
  const [message, setMessage] = useState("");
  const [visible, setVisible] = useState(false);
  const timer = useRef(0);

  const toast = useCallback<ToastFn>((next) => {
    setMessage(next);
    setVisible(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setVisible(false), VISIBLE_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className={cx(
          "fixed bottom-[calc(7rem+env(safe-area-inset-bottom))] left-1/2 z-50 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full bg-inverse-surface px-6 py-3.5 text-sm font-bold text-inverse-on-surface shadow-elevation-3",
          "transition-[transform,opacity] duration-(--duration-slow) ease-spring",
          visible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-40 opacity-0",
        )}
      >
        {message}
      </div>
    </ToastContext.Provider>
  );
};

// Returns a function that shows a short message. Must be used below SnackbarProvider.
export const useToast = (): ToastFn => useContext(ToastContext);
