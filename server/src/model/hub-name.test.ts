import { expect, test } from "bun:test";
import { parseBridgeDescription, parseBridgeName, parseHubDescription } from "./hub-name.m";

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

test("bridge descriptions are trimmed, normalise line breaks and allow 0–200 code points", () => {
  expect(parseBridgeDescription("  Hi there \r\nsecond line\rthird  ")).toBe("Hi there \nsecond line\nthird");
  expect(parseBridgeDescription("   ")).toBe("");
  expect(parseBridgeDescription("")).toBe("");
  expect(parseBridgeDescription("a\tb")).toBe("a\tb");
  expect(parseBridgeDescription("🍑".repeat(200))).toBe("🍑".repeat(200));
  expect(parseBridgeDescription("🍑".repeat(201))).toBeNull();
  expect(parseBridgeDescription("bell\u0007")).toBeNull();
  expect(parseBridgeDescription(null)).toBeNull();
});

test("hub descriptions allow up to 500 code points", () => {
  expect(parseHubDescription("x".repeat(500))).toBe("x".repeat(500));
  expect(parseHubDescription("x".repeat(501))).toBeNull();
  expect(parseHubDescription("Rules:\n1. Be nice")).toBe("Rules:\n1. Be nice");
});
