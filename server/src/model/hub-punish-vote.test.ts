import { describe, expect, test } from "bun:test";
import { pluralityWinner, tallyChoices } from "./hub-vote.m";

describe("punishment vote tally", () => {
  test("counts every candidate and ignores ballots for dropped ones", () => {
    const choices = new Map([["m1", "a"], ["m2", "b"], ["m3", "a"], ["m4", "gone"]]);
    expect(tallyChoices(choices, ["a", "b", "c"])).toEqual({ a: 2, b: 1, c: 0 });
  });

  test("the most votes wins", () => {
    expect(pluralityWinner({ a: 2, b: 1, c: 0 })).toEqual({ winner: "a", tied: ["a"] });
  });

  test("no votes punishes nobody", () => {
    expect(pluralityWinner({ a: 0, b: 0 }).winner).toBeNull();
    expect(pluralityWinner({}).winner).toBeNull();
  });

  test("a tie is broken at random among the tied only", () => {
    const counts = { a: 2, b: 2, c: 1 };
    expect(pluralityWinner(counts, () => 0)).toEqual({ winner: "a", tied: ["a", "b"] });
    expect(pluralityWinner(counts, () => 0.99)).toEqual({ winner: "b", tied: ["a", "b"] });
    // A random source returning 1 (out of contract) still picks a tied candidate.
    expect(pluralityWinner(counts, () => 1).winner).toBe("b");
  });
});
