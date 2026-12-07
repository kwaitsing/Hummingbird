// Slider values live outside React state so they survive the 2 s state polls and
// are never overwritten by server data. Components subscribe via useSyncExternalStore.

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const values = new Map<string, number>();
const ranges = new Map<string, [number, number]>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeOutputs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getOutput(key: string, lo: number, hi: number): number {
  return clamp(values.get(key) ?? 0, lo, hi);
}

export function setOutput(key: string, raw: number, lo: number, hi: number): number {
  const next = clamp(Math.round(raw), lo, hi);
  if (values.get(key) !== next) {
    values.set(key, next);
    emit();
  }
  return next;
}

// Called by mounted sliders so Stop can find them by channel prefix.
export function registerRange(key: string, lo: number, hi: number): void {
  ranges.set(key, [lo, hi]);
}

// Stop: every mounted slider of the channel goes to 0, or to its nearest bound.
export function resetChannelOutputs(channelId: string): void {
  const prefix = `${channelId}|`;
  for (const [key, [lo, hi]] of ranges) {
    if (key.startsWith(prefix)) setOutput(key, 0, lo, hi);
  }
}
