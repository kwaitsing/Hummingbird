import { useEffect, useRef } from "react";

// Predicates that report "don't reload right now" (e.g. a pattern is playing, a toy is connected).
const checks = new Set<() => boolean>();

// Registers a busy predicate. Returns the function that removes it.
export const registerBusy = (check: () => boolean): (() => void) => {
  checks.add(check);
  return () => {
    checks.delete(check);
  };
};

// True while any dialog is open or any registered predicate reports busy.
export const isBusy = (): boolean => {
  if (document.querySelector("dialog[open]") !== null) return true;
  for (const check of checks) {
    if (check()) return true;
  }
  return false;
};

// Marks the calling component busy while `busy` is true. Registers once on mount and unregisters on unmount.
export const useBusyWhile = (busy: boolean): void => {
  const ref = useRef(busy);
  useEffect(() => {
    ref.current = busy;
  }, [busy]);
  useEffect(() => registerBusy(() => ref.current), []);
};
