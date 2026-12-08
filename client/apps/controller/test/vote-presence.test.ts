import { expect, test } from "bun:test";
import { claimVote, inlineVotes } from "../src/lib/vote-presence";

test("a vote stays shown inline until its last inline view releases it", () => {
  const first = claimVote("v1");
  const second = claimVote("v1");
  const other = claimVote("v2");
  expect([...inlineVotes()].sort()).toEqual(["v1", "v2"]);
  first();
  first(); // releasing twice is a no-op
  expect(inlineVotes().has("v1")).toBe(true);
  second();
  expect(inlineVotes().has("v1")).toBe(false);
  other();
  expect(inlineVotes().size).toBe(0);
});
