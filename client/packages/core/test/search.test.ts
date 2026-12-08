import { expect, test } from "bun:test";
import { foldText, matchesQuery } from "../src/search";

test("folds case and accents", () => {
  expect(foldText("Café NIGHT")).toBe("cafe night");
});

test("every term must match some field; empty matches all", () => {
  expect(matchesQuery("", "Friday")).toBe(true);
  expect(matchesQuery("   ", "Friday")).toBe(true);
  expect(matchesQuery("fri", "Friday")).toBe(true);
  expect(matchesQuery("cafe", "Café night")).toBe(true);
  expect(matchesQuery("group rules", "Group night", "House rules")).toBe(true);
  expect(matchesQuery("group solo", "Group night", "House rules")).toBe(false);
  expect(matchesQuery("x", undefined, "")).toBe(false);
});
