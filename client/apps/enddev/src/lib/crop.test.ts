import { expect, test } from "bun:test";
import { coverCrop, coverDimensions, COVER_RATIO } from "./crop";

test("portrait cover crops to centered landscape without stretching", () => {
  const crop = coverCrop(900, 1600, 1, 0.5, 0.5);
  expect(crop.width).toBe(900);
  expect(crop.width / crop.height).toBeCloseTo(COVER_RATIO);
  expect(crop.y).toBeCloseTo((1600 - crop.height) / 2);
});

test("bridge-selected square, portrait and custom ratios match the exported rectangle", () => {
  for (const ratio of [1, 3 / 4, 4 / 3, 2.3]) {
    const crop = coverCrop(1600, 900, 2, 0.5, 0.5, ratio);
    expect(crop.width / crop.height).toBeCloseTo(ratio);
    expect(crop.x).toBeGreaterThanOrEqual(0);
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.x + crop.width).toBeLessThanOrEqual(1600);
    expect(crop.y + crop.height).toBeLessThanOrEqual(900);
  }
  expect(coverDimensions("960", "1280")).toEqual({ width: 960, height: 1280 });
  for (const invalid of ["", "0", "-1", "1.5", "2049", "Infinity"]) {
    expect(coverDimensions(invalid, "720")).toBeNull();
  }
});

test("zoom and edge positions keep the selected rectangle inside the source", () => {
  for (const [width, height] of [[2400, 800], [800, 2400], [1600, 900]]) {
    for (const zoom of [1, 2, 4]) {
      const crop = coverCrop(width!, height!, zoom, 5, -5);
      expect(crop.x + crop.width).toBeCloseTo(width!);
      expect(crop.y).toBe(0);
      expect(crop.width / crop.height).toBeCloseTo(COVER_RATIO);
      expect(crop.height).toBeLessThanOrEqual(height!);
    }
  }
});
