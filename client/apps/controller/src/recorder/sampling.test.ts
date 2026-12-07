import { describe, expect, test } from "bun:test";
import {
  applyTapBurst,
  clamp01,
  combineLevels,
  createPressureTracker,
  createTrackBuffer,
  finishTake,
  formatTimer,
  isQuickTap,
  pointerLevel,
  sourceLevel,
  trimSilence,
  type PointerReading,
} from "./sampling";
import type { Point } from "./rdp";

const reading = (overrides: Partial<PointerReading>): PointerReading => ({
  pointerType: "mouse",
  pressure: 0,
  clientY: 0,
  top: 0,
  height: 100,
  pressureIsReal: false,
  ...overrides,
});

describe("pointerLevel", () => {
  test("maps height to intensity, top = 1 and bottom = 0", () => {
    expect(pointerLevel(reading({ clientY: 0 }))).toBe(1);
    expect(pointerLevel(reading({ clientY: 50 }))).toBe(0.5);
    expect(pointerLevel(reading({ clientY: 100 }))).toBe(0);
  });

  test("clamps positions outside the pad", () => {
    expect(pointerLevel(reading({ clientY: -40 }))).toBe(1);
    expect(pointerLevel(reading({ clientY: 180 }))).toBe(0);
  });

  test("uses pressure in place of height only when it is real", () => {
    expect(pointerLevel(reading({ pointerType: "pen", pressure: 0.8, clientY: 90, pressureIsReal: true }))).toBe(0.8);
    expect(pointerLevel(reading({ pointerType: "pen", pressure: 0.8, clientY: 90, pressureIsReal: false }))).toBeCloseTo(0.1);
  });

  test("returns 0 for a degenerate pad", () => {
    expect(pointerLevel(reading({ height: 0 }))).toBe(0);
  });
});

describe("createPressureTracker", () => {
  test("never trusts mouse pressure", () => {
    const tracker = createPressureTracker();
    expect(tracker.observe("mouse", 0.3)).toBe(false);
    expect(tracker.observe("mouse", 0.7)).toBe(false);
  });

  test("ignores 0 and the 0.5 placeholder", () => {
    const tracker = createPressureTracker();
    expect(tracker.observe("touch", 0)).toBe(false);
    expect(tracker.observe("touch", 0.5)).toBe(false);
    expect(tracker.observe("touch", 0.5)).toBe(false);
  });

  test("treats a constant 1 as not real, because some touch devices report it with no force sensor", () => {
    const tracker = createPressureTracker();
    for (let i = 0; i < 20; i++) expect(tracker.observe("touch", 1)).toBe(false);
  });

  test("trusts pressure once it varies", () => {
    const tracker = createPressureTracker();
    expect(tracker.observe("pen", 0.2)).toBe(false);
    expect(tracker.observe("pen", 0.6)).toBe(true);
    expect(tracker.observe("pen", 1)).toBe(true);
  });
});

describe("combineLevels and clamp01", () => {
  test("takes the maximum, and 0 when empty", () => {
    expect(combineLevels([0.2, 0.9, 0.4])).toBe(0.9);
    expect(combineLevels([])).toBe(0);
  });

  test("clamps values and rejects NaN", () => {
    expect(clamp01(2)).toBe(1);
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(Number.NaN)).toBe(0);
    expect(combineLevels([1.5, 0.2])).toBe(1);
  });
});

describe("createTrackBuffer", () => {
  test("samples on the 30 Hz grid and does not repeat points", () => {
    const buffer = createTrackBuffer();
    buffer.sampleUpTo(100, 0.7);
    expect(buffer.points.map((p) => p.t)).toEqual([0, 33, 67, 100]);
    expect(buffer.points.every((p) => p.v === 0.7)).toBe(true);

    buffer.sampleUpTo(100, 0.2);
    expect(buffer.points).toHaveLength(4);
  });

  test("catches up after a long frame", () => {
    const buffer = createTrackBuffer();
    buffer.sampleUpTo(1010, 0.5);
    expect(buffer.points).toHaveLength(31);
    expect(buffer.points[30]!.t).toBe(1000);
  });

  test("closeAt appends a final silent sample once", () => {
    const buffer = createTrackBuffer();
    buffer.sampleUpTo(50, 1);
    buffer.closeAt(60);
    buffer.closeAt(60);
    const last = buffer.points[buffer.points.length - 1]!;
    expect(last).toEqual({ t: 60, v: 0 });
    expect(buffer.points.filter((p) => p.t === 60)).toHaveLength(1);
  });
});

describe("tap bursts", () => {
  test("isQuickTap is true below 150 ms only", () => {
    expect(isQuickTap(0, 100)).toBe(true);
    expect(isQuickTap(0, 149.9)).toBe(true);
    expect(isQuickTap(0, 150)).toBe(false);
  });

  test("applyTapBurst holds the level for 120 ms, then drops to 0 until release", () => {
    const points: Point[] = [0, 33, 67, 100, 133, 167].map((t) => ({ t, v: 0.6 }));
    applyTapBurst(points, 0, 150, 0.9);
    expect(points.map((p) => p.v)).toEqual([0.9, 0.9, 0.9, 0.9, 0, 0.6]);
  });

  test("sourceLevel adds active bursts to the held pointers", () => {
    const bursts = [{ from: 40, until: 160, level: 0.9 }];
    expect(sourceLevel([0.2], bursts, 30)).toBe(0.2);
    expect(sourceLevel([0.2], bursts, 50)).toBe(0.9);
    expect(sourceLevel([0.2], bursts, 160)).toBe(0.2);
    expect(sourceLevel([], [], 0)).toBe(0);
  });
});

describe("trimSilence", () => {
  const at = (values: number[]): Point[] => values.map((v, i) => ({ t: i * 33.3, v }));

  test("keeps one silent sample either side and rebases time to 0", () => {
    const trimmed = trimSilence(at([0, 0, 0.5, 0.6, 0, 0]));
    expect(trimmed).toEqual([
      { t: 0, v: 0 },
      { t: 33, v: 0.5 },
      { t: 67, v: 0.6 },
      { t: 100, v: 0 },
    ]);
  });

  test("adds no leading pad when the take starts loud", () => {
    const trimmed = trimSilence(at([0.5, 0.2, 0, 0]));
    expect(trimmed).toEqual([
      { t: 0, v: 0.5 },
      { t: 33, v: 0.2 },
      { t: 67, v: 0 },
    ]);
  });

  test("returns nothing for an all-silent take", () => {
    expect(trimSilence(at([0, 0, 0]))).toEqual([]);
  });
});

describe("finishTake", () => {
  test("trims, then simplifies, and ends at silence", () => {
    const raw: Point[] = [];
    for (let i = 0; i < 30; i++) raw.push({ t: i * 33.3, v: i < 5 || i > 25 ? 0 : 0.7 });
    const result = finishTake(raw);
    expect(result[0]!.t).toBe(0);
    expect(result[0]!.v).toBe(0);
    expect(result[result.length - 1]!.v).toBe(0);
    expect(result.length).toBeLessThanOrEqual(6);
  });
});

describe("formatTimer", () => {
  test("formats mm:ss.t", () => {
    expect(formatTimer(0)).toBe("00:00.0");
    expect(formatTimer(12345)).toBe("00:12.3");
    expect(formatTimer(299999)).toBe("04:59.9");
    expect(formatTimer(-5)).toBe("00:00.0");
  });
});
