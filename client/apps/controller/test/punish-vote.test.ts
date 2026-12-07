import { describe, expect, test } from "bun:test";

Object.assign(globalThis, { __APP_VERSION__: "test@b01" });
const { emptyPunishVote, parsePunishSeconds, parsePunishVoteFrame, pickPunishCandidate, reducePunishVote } = await import("../src/lib/punish-vote-state");

const vote = {
  id: "v1",
  by: "c1",
  seconds: 30,
  candidates: ["a", "b"],
  counts: { a: 1, b: 0 },
  voted: ["c2"],
  createdAt: 1000,
  deadline: 31000,
};

describe("punishment vote frames", () => {
  test("parses vote and verdict frames", () => {
    expect(parsePunishVoteFrame({ type: "punish.vote", vote })).toEqual({ type: "vote", vote });
    expect(parsePunishVoteFrame({ type: "punish.verdict", vote: "v1", bridge: "a", seconds: 30, counts: { a: 1 }, tie: true }))
      .toEqual({ type: "verdict", verdict: { vote: "v1", bridge: "a", seconds: 30, counts: { a: 1 }, tie: true } });
    expect(parsePunishVoteFrame({ type: "punish.verdict", vote: "v1", bridge: null, seconds: 30, counts: {}, tie: false }))
      ?.toMatchObject({ verdict: { bridge: null } });
  });

  test("rejects malformed frames and ignores unrelated ones", () => {
    expect(parsePunishVoteFrame({ type: "punish.vote", vote: { ...vote, counts: { a: "1" } } })).toBeNull();
    expect(parsePunishVoteFrame({ type: "punish.vote", vote: { ...vote, candidates: [1] } })).toBeNull();
    expect(parsePunishVoteFrame({ type: "punish.verdict", vote: "v1", bridge: 3, seconds: 30, counts: {} })).toBeNull();
    expect(parsePunishVoteFrame({ type: "punish", bridge: "a", until: 5 })).toBeNull();
    expect(parsePunishVoteFrame({ type: "closed" })).toEqual({ type: "reset" });
  });
});

describe("punishment vote state", () => {
  test("keeps the local pick while the same vote updates, and clears it on the verdict", () => {
    let model = reducePunishVote(emptyPunishVote(), { type: "vote", vote });
    model = pickPunishCandidate(model, "b");
    expect(model.mine).toBe("b");
    model = reducePunishVote(model, { type: "vote", vote: { ...vote, counts: { a: 1, b: 1 }, voted: ["c2", "c1"] } });
    expect(model.mine).toBe("b");
    // The picked candidate left: the pick is void.
    model = reducePunishVote(model, { type: "vote", vote: { ...vote, candidates: ["a"], counts: { a: 1 } } });
    expect(model.mine).toBeNull();
    // A verdict for another vote changes nothing; its own verdict ends it.
    const other = { vote: "v0", bridge: null, seconds: 1, counts: {}, tie: false };
    expect(reducePunishVote(model, { type: "verdict", verdict: other })).toBe(model);
    expect(reducePunishVote(model, { type: "verdict", verdict: { ...other, vote: "v1" } })).toEqual(emptyPunishVote());
  });

  test("ignores picks outside the ballot", () => {
    const model = reducePunishVote(emptyPunishVote(), { type: "vote", vote });
    expect(pickPunishCandidate(model, "z")).toBe(model);
    expect(pickPunishCandidate(emptyPunishVote(), "a").mine).toBeNull();
  });

  test("duration input follows the server limits", () => {
    expect(parsePunishSeconds("30")).toBe(30);
    expect(parsePunishSeconds("3600")).toBe(3600);
    expect(parsePunishSeconds("3601")).toBeNull();
    expect(parsePunishSeconds("0")).toBeNull();
    expect(parsePunishSeconds("1.5")).toBeNull();
    expect(parsePunishSeconds("")).toBeNull();
  });
});
