// Pure recorder logic: input → level, the 30 Hz sample grid, tap bursts, silence trimming and timer text.
// No React and no storage imports, so everything here is unit-tested with `bun test`.

import { RDP_EPSILON, simplifyPoints, type Point } from "./rdp";

export const SAMPLE_RATE_HZ = 30;
export const SAMPLE_INTERVAL_MS = 1000 / SAMPLE_RATE_HZ;
export const MAX_RECORDING_MS = 5 * 60 * 1000;
// A press shorter than this, with no other finger down, counts as a tap.
export const TAP_MAX_MS = 150;
// A tap's burst holds its level for this long, then drops to 0.
export const TAP_BURST_MS = 120;
// Samples at or below this value are silence for trimming purposes.
export const SILENCE_THRESHOLD = 0.001;
// Width of the scrolling live waveform.
export const WAVEFORM_WINDOW_MS = 8000;

export const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

// The strongest of several inputs. No active input means 0.
export const combineLevels = (levels: readonly number[]): number =>
  levels.reduce((max, level) => Math.max(max, clamp01(level)), 0);

export interface PointerReading {
  pointerType: string;
  pressure: number;
  clientY: number;
  /** Top edge of the pad, in the same coordinates as clientY. */
  top: number;
  height: number;
  /** From a PressureTracker: true once this device's pressure has been seen to vary. */
  pressureIsReal: boolean;
}

// Real pressure is a pen or touch reading that is not 0 (not reported) or 0.5 (the placeholder with no force sensor).
// Some touch devices report a constant 1 with no force sensor, so a reading only counts as real after it has changed.
export interface PressureTracker {
  observe: (pointerType: string, pressure: number) => boolean;
}

export const createPressureTracker = (): PressureTracker => {
  let last: number | null = null;
  let varied = false;
  return {
    observe: (pointerType, pressure) => {
      const candidate = (pointerType === "pen" || pointerType === "touch") && pressure > 0 && pressure !== 0.5;
      if (!candidate) return false;
      if (last !== null && last !== pressure) varied = true;
      last = pressure;
      return varied;
    },
  };
};

// Intensity for one pointer: real pressure when available, otherwise height (top = 1, bottom = 0).
export const pointerLevel = (reading: PointerReading): number => {
  if (reading.pressureIsReal) return clamp01(reading.pressure);
  if (reading.height <= 0) return 0;
  return clamp01(1 - (reading.clientY - reading.top) / reading.height);
};

export interface Burst {
  /** Track time when the burst starts (the tap's down time), in ms. */
  from: number;
  /** Track time when the burst ends (exclusive), in ms. */
  until: number;
  level: number;
}

// Level the recorder samples at `elapsedMs`: the held pointers, or an active tap burst, whichever is stronger.
export const sourceLevel = (pointerLevels: readonly number[], bursts: readonly Burst[], elapsedMs: number): number => {
  const burstLevels = bursts.filter((burst) => elapsedMs >= burst.from && elapsedMs < burst.until).map((burst) => burst.level);
  return combineLevels([...pointerLevels, ...burstLevels]);
};

export const isQuickTap = (downMs: number, upMs: number): boolean => upMs - downMs < TAP_MAX_MS;

// Rewrites samples that were already taken during a solo tap, so the burst shape holds for the whole tap:
// the first TAP_BURST_MS at `level`, then 0 until release.
export const applyTapBurst = (points: Point[], downMs: number, upMs: number, level: number): void => {
  for (const point of points) {
    if (point.t < downMs || point.t > upMs) continue;
    point.v = point.t < downMs + TAP_BURST_MS ? clamp01(level) : 0;
  }
};

export interface TrackBuffer {
  readonly points: Point[];
  /** Appends grid samples (every 1000/30 ms) up to `elapsedMs`, all at `level`. */
  sampleUpTo: (elapsedMs: number, level: number) => void;
  /** Appends a final 0 sample at `elapsedMs` so the take ends at silence. */
  closeAt: (elapsedMs: number) => void;
}

// Sample grid driven by elapsed time, not by frame count, so it stays at 30 Hz whatever the frame rate.
export const createTrackBuffer = (): TrackBuffer => {
  const points: Point[] = [];
  let nextIndex = 0;

  return {
    points,
    sampleUpTo: (elapsedMs, level) => {
      while (nextIndex * SAMPLE_INTERVAL_MS <= elapsedMs) {
        points.push({ t: Math.round(nextIndex * SAMPLE_INTERVAL_MS), v: clamp01(level) });
        nextIndex++;
      }
    },
    closeAt: (elapsedMs) => {
      const last = points[points.length - 1];
      if (last && last.t >= elapsedMs) return;
      points.push({ t: Math.round(elapsedMs), v: 0 });
    },
  };
};

// Drops leading and trailing silence. One silent sample is kept on each side, so the pattern starts and ends at 0. Output t starts at 0.
export const trimSilence = (points: readonly Point[], threshold: number = SILENCE_THRESHOLD): Point[] => {
  const first = points.findIndex((point) => point.v > threshold);
  if (first === -1) return [];

  let last = points.length - 1;
  while (last > first && points[last]!.v <= threshold) last--;

  const from = Math.max(0, first - 1);
  const to = Math.min(points.length - 1, last + 1);
  const kept = points.slice(from, to + 1);
  const origin = kept[0]!.t;
  return kept.map((point) => ({ t: Math.round(point.t - origin), v: clamp01(point.v) }));
};

// The pipeline that runs on stop: trim the silence, then simplify.
export const finishTake = (raw: readonly Point[]): Point[] => simplifyPoints(trimSilence(raw), RDP_EPSILON);

const pad2 = (value: number): string => String(value).padStart(2, "0");

// mm:ss.t, for example 00:12.3.
export const formatTimer = (ms: number): string => {
  const tenths = Math.floor(Math.max(0, ms) / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${pad2(minutes)}:${pad2(seconds)}.${tenths % 10}`;
};

export interface WaveformFrame {
  points: readonly Point[];
  elapsedMs: number;
}
