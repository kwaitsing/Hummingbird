import { expect, test } from "bun:test";
import { parseBridgeName } from "./hub-name.m";

test("bridge names are trimmed and 1–32 code points", () => {
  expect(parseBridgeName("  Alice  ")).toBe("Alice");
  expect(parseBridgeName("   ")).toBeNull();
  expect(parseBridgeName("")).toBeNull();
  expect(parseBridgeName("x".repeat(32))).toBe("x".repeat(32));
  expect(parseBridgeName("x".repeat(33))).toBeNull();
  expect(parseBridgeName("🍑".repeat(32))).toBe("🍑".repeat(32));
  expect(parseBridgeName("🍑".repeat(33))).toBeNull();
  expect(parseBridgeName(42)).toBeNull();
});
