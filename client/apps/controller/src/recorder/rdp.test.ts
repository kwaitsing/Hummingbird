import { describe, expect, test } from "bun:test";
import { perpendicularDistance, simplifyPoints, type Point } from "./rdp";

// Deterministic pseudo-random numbers, so failures reproduce.
const seeded = (seed: number) => {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
};

describe("perpendicularDistance", () => {
  test("measures height above a horizontal segment", () => {
    expect(perpendicularDistance({ t: 0.5, v: 1 }, { t: 0, v: 0 }, { t: 1, v: 0 })).toBeCloseTo(1);
  });

  test("falls back to point distance for a zero-length segment", () => {
    expect(perpendicularDistance({ t: 3, v: 4 }, { t: 0, v: 0 }, { t: 0, v: 0 })).toBeCloseTo(5);
  });
});

describe("simplifyPoints", () => {
  test("returns copies for one or two points", () => {
    const input = [{ t: 0, v: 0 }, { t: 10, v: 1 }];
    const output = simplifyPoints(input);
    expect(output).toEqual(input);
    expect(output[0]).not.toBe(input[0]);
    expect(simplifyPoints([])).toEqual([]);
  });

  test("drops collinear middle points", () => {
    const input = [
      { t: 0, v: 0 },
      { t: 100, v: 0.25 },
      { t: 200, v: 0.5 },
      { t: 300, v: 0.75 },
      { t: 400, v: 1 },
    ];
    expect(simplifyPoints(input)).toEqual([input[0]!, input[4]!]);
  });

  test("keeps a sharp peak", () => {
    const input = [
      { t: 0, v: 0 },
      { t: 50, v: 1 },
      { t: 100, v: 0 },
    ];
    expect(simplifyPoints(input)).toEqual(input);
  });

  test("honours epsilon on the value axis", () => {
    // The middle point sits 0.01 above the straight line from (0,0) to (100,0).
    const input = [
      { t: 0, v: 0 },
      { t: 50, v: 0.01 },
      { t: 100, v: 0 },
    ];
    expect(simplifyPoints(input, 0.02)).toHaveLength(2);
    expect(simplifyPoints(input, 0.005)).toHaveLength(3);
  });

  test("keeps original t values and endpoints", () => {
    const input = [
      { t: 7, v: 0 },
      { t: 40, v: 0.9 },
      { t: 99, v: 0.1 },
      { t: 130, v: 0.4 },
    ];
    const output = simplifyPoints(input);
    expect(output[0]).toEqual(input[0]!);
    expect(output[output.length - 1]).toEqual(input[3]!);
    for (const point of output) expect(input).toContainEqual(point);
  });

  test("collapses a zero-span recording to its endpoints", () => {
    const input = [
      { t: 5, v: 0 },
      { t: 5, v: 0.5 },
      { t: 5, v: 1 },
    ];
    expect(simplifyPoints(input)).toEqual([input[0]!, input[2]!]);
  });

  test("keeps every removed point within epsilon of the result", () => {
    const random = seeded(42);
    const input: Point[] = [];
    for (let i = 0; i < 600; i++) input.push({ t: i * 33, v: Math.min(1, Math.max(0, 0.5 + 0.4 * Math.sin(i / 20) + (random() - 0.5) * 0.1)) });

    const epsilon = 0.02;
    const output = simplifyPoints(input, epsilon);
    expect(output.length).toBeLessThan(input.length);

    // RDP's guarantee: each removed point is within epsilon of the chord that spans it (measured on the normalised axes).
    const span = input[input.length - 1]!.t - input[0]!.t;
    const normalise = (p: Point): Point => ({ t: (p.t - input[0]!.t) / span, v: p.v });
    const kept = new Set(output.map((p) => p.t));
    for (const point of input) {
      if (kept.has(point.t)) continue;
      const index = output.findIndex((candidate, i) => i < output.length - 1 && candidate.t <= point.t && point.t <= output[i + 1]!.t);
      expect(index).toBeGreaterThanOrEqual(0);
      const distance = perpendicularDistance(normalise(point), normalise(output[index]!), normalise(output[index + 1]!));
      expect(distance).toBeLessThanOrEqual(epsilon + 1e-9);
    }
  });

  test("handles a long recording without overflowing the stack", () => {
    const input: Point[] = [];
    for (let i = 0; i < 9000; i++) input.push({ t: i * 33.3, v: 0.5 + 0.5 * Math.sin(i * 0.37) });
    const output = simplifyPoints(input);
    expect(output.length).toBeGreaterThan(2);
    expect(output[0]).toEqual(input[0]!);
    expect(output[output.length - 1]).toEqual(input[input.length - 1]!);
  });
});
