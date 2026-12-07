// Leading + trailing throttle per key: the first call sends at once, calls within
// THROTTLE_MS are coalesced, and the latest one is sent when the window ends.

const THROTTLE_MS = 100;

interface Slot {
  timer: number;
  pending: (() => void) | null;
}

const slots = new Map<string, Slot>();

function fire(slot: Slot, run: () => void): void {
  slot.timer = window.setTimeout(() => {
    slot.timer = 0;
    const next = slot.pending;
    slot.pending = null;
    if (next) fire(slot, next);
  }, THROTTLE_MS);
  run();
}

export function throttled(
  key: string,
  job: () => Promise<unknown>,
  onError: (err: unknown) => void,
): void {
  const run = () => {
    void job().catch(onError);
  };
  let slot = slots.get(key);
  if (!slot) {
    slot = { timer: 0, pending: null };
    slots.set(key, slot);
  }
  if (slot.timer) {
    slot.pending = run;
    return;
  }
  fire(slot, run);
}

// Drops queued trailing sends for keys starting with prefix (used by Stop).
export function cancelPending(prefix: string): void {
  for (const [key, slot] of slots) {
    if (key.startsWith(prefix)) slot.pending = null;
  }
}
