import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Point } from "./rdp";
import {
  applyTapBurst,
  createPressureTracker,
  createTrackBuffer,
  isQuickTap,
  MAX_RECORDING_MS,
  pointerLevel,
  sourceLevel,
  TAP_BURST_MS,
  type Burst,
  type PressureTracker,
  type TrackBuffer,
  type WaveformFrame,
} from "./sampling";

const HAPTIC_START_MS = 30;
const HAPTIC_STOP_MS: number[] = [40, 60, 40];
const NO_POINTS: readonly Point[] = [];

const vibrate = (pattern: number | number[]): void => {
  if ("vibrate" in navigator) navigator.vibrate(pattern);
};

interface PointerState {
  downMs: number;
  level: number;
  /** True when another finger was down at some point during this press. Shared presses never count as taps. */
  shared: boolean;
}

interface ActiveTake {
  buffer: TrackBuffer;
  startedAt: number;
  frame: number;
  pointers: Map<number, PointerState>;
  bursts: Burst[];
  uiUpdatedAt: number;
}

export interface TakeRecorderOptions {
  /** Called every frame while recording, and with 0 when the take ends. */
  onLevel: (level: number) => void;
  /** Called once when a take ends, manually or at the length limit. Receives the raw 30 Hz samples. */
  onFinish: (points: Point[]) => void;
}

// Owns the touch-pad input, the 30 Hz sample loop and the elapsed timer for one recording at a time.
export const useTakeRecorder = (options: TakeRecorderOptions) => {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const takeRef = useRef<ActiveTake | null>(null);
  const pressureRef = useRef<PressureTracker | null>(null);
  const elapsedRef = useRef(0);
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  // Read by the waveform canvas on every frame. Stable identity, so it never restarts the canvas loop.
  const readWaveform = useCallback(
    (): WaveformFrame => ({ points: takeRef.current?.buffer.points ?? NO_POINTS, elapsedMs: elapsedRef.current }),
    [],
  );

  const stop = (): void => {
    const take = takeRef.current;
    if (!take) return;
    cancelAnimationFrame(take.frame);
    takeRef.current = null;

    const elapsed = performance.now() - take.startedAt;
    take.buffer.closeAt(elapsed);
    elapsedRef.current = elapsed;
    setElapsedMs(elapsed);
    setRecording(false);
    optionsRef.current.onLevel(0);
    vibrate(HAPTIC_STOP_MS);
    optionsRef.current.onFinish(take.buffer.points);
  };

  const frame = (): void => {
    const take = takeRef.current;
    if (!take) return;

    const elapsed = performance.now() - take.startedAt;
    elapsedRef.current = elapsed;
    take.bursts = take.bursts.filter((burst) => elapsed < burst.until);
    const pointerLevels = [...take.pointers.values()].map((pointer) => pointer.level);
    const level = sourceLevel(pointerLevels, take.bursts, elapsed);

    take.buffer.sampleUpTo(elapsed, level);
    optionsRef.current.onLevel(level);

    if (elapsed >= MAX_RECORDING_MS) {
      stop();
      return;
    }
    if (elapsed - take.uiUpdatedAt >= 100) {
      take.uiUpdatedAt = elapsed;
      setElapsedMs(elapsed);
    }
    take.frame = requestAnimationFrame(frame);
  };

  const beginTake = (): void => {
    if (takeRef.current) return;
    const take: ActiveTake = {
      buffer: createTrackBuffer(),
      startedAt: performance.now(),
      frame: 0,
      pointers: new Map(),
      bursts: [],
      uiUpdatedAt: 0,
    };
    takeRef.current = take;
    elapsedRef.current = 0;
    setElapsedMs(0);
    setRecording(true);
    vibrate(HAPTIC_START_MS);
    take.frame = requestAnimationFrame(frame);
  };

  const readLevel = (event: ReactPointerEvent<HTMLElement>): number => {
    pressureRef.current ??= createPressureTracker();
    const pressureIsReal = pressureRef.current.observe(event.pointerType, event.pressure);
    const rect = event.currentTarget.getBoundingClientRect();
    return pointerLevel({
      pointerType: event.pointerType,
      pressure: event.pressure,
      clientY: event.clientY,
      top: rect.top,
      height: rect.height,
      pressureIsReal,
    });
  };

  // The first touch on an armed pad starts the take.
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>): void => {
    beginTake();
    const take = takeRef.current;
    if (!take) return;

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture is best-effort. Without it, a drag that leaves the pad stops updating.
    }

    const shared = take.pointers.size > 0;
    for (const pointer of take.pointers.values()) pointer.shared = true;
    take.pointers.set(event.pointerId, {
      downMs: performance.now() - take.startedAt,
      level: readLevel(event),
      shared,
    });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>): void => {
    const pointer = takeRef.current?.pointers.get(event.pointerId);
    if (!pointer) return;
    pointer.level = readLevel(event);
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLElement>): void => {
    const take = takeRef.current;
    const pointer = take?.pointers.get(event.pointerId);
    if (!take || !pointer) return;

    const upMs = performance.now() - take.startedAt;
    take.pointers.delete(event.pointerId);
    if (pointer.shared || !isQuickTap(pointer.downMs, upMs)) return;

    // Fix up samples already taken during the tap, and add a burst for the samples still to come.
    applyTapBurst(take.buffer.points, pointer.downMs, upMs, pointer.level);
    take.bursts.push({ from: pointer.downMs, until: pointer.downMs + TAP_BURST_MS, level: pointer.level });
  };

  // Leaving the screen mid-take ends it cleanly, so the device is never left running.
  useEffect(
    () => () => {
      if (takeRef.current) stop();
    },
    [],
  );

  return {
    recording,
    elapsedMs,
    readWaveform,
    stop,
    pad: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
  };
};
