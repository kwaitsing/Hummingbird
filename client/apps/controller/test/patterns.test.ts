import { describe, expect, test } from "bun:test";
import type { Pattern } from "../src/lib/patterns";

Object.assign(globalThis, { __APP_VERSION__: "test@b01" });
const { builtins, isPattern, sampleAt } = await import("../src/lib/patterns");

const pattern: Pattern = { id: "test", name: "Test", builtin: false, duration: 1000, points: [{ t: 100, v: 0 }, { t: 600, v: 1 }, { t: 1000, v: 0.5 }], loop: false, interpolation: "linear", createdAt: 0 };
describe("patterns", () => {
  test("linear sampling clamps time and interpolates", () => {
    expect(sampleAt(pattern, -10)).toBe(0);
    expect(sampleAt(pattern, 350)).toBeCloseTo(0.5);
    expect(sampleAt(pattern, 600)).toBe(1);
    expect(sampleAt(pattern, 1200)).toBe(0.5);
    expect(sampleAt({ ...pattern, points: [] }, 10)).toBe(0);
  });
  test("step sampling holds previous value", () => {
    const stepped = { ...pattern, interpolation: "step" as const };
    expect(sampleAt(stepped, 599)).toBe(0);
    expect(sampleAt(stepped, 600)).toBe(1);
  });
  test("built-ins are valid, deterministic and sampled in range", () => {
    expect(builtins.map(p => p.id)).toEqual(["wave", "pulse", "ramp-up", "ramp-down", "heartbeat", "staircase", "random-walk"]);
    for (const p of builtins) {
      expect(isPattern(p)).toBe(true);
      for (let t = 0; t <= p.duration; t += 37) {
        expect(sampleAt(p, t)).toBeGreaterThanOrEqual(0);
        expect(sampleAt(p, t)).toBeLessThanOrEqual(1);
      }
    }
    expect(builtins.find(p => p.id === "random-walk")!.points[0]!.v).toBeCloseTo(0.4133, 3);
  });
});
