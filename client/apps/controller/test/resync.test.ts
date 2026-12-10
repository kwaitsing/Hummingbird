import { describe, expect, test } from "bun:test";

// Unstable networks: dead-socket detection, server clock, server-confirmed ballots and reconnect resync.

Object.assign(globalThis, { __APP_VERSION__: "test@b01" });
const { emptyModel, parseHubMessage, reduceHub } = await import("../src/lib/hub-state");
const { emptyPunishVote, parsePunishVoteFrame, pickPunishCandidate, reducePunishVote } = await import("../src/lib/punish-vote-state");
const { heartbeatStep, newHeartbeat, HANDSHAKE_WITHIN_MS, PING_EVERY_MS, PONG_WITHIN_MS } = await import("../src/lib/heartbeat");
const { ServerClock } = await import("../src/lib/clock");
const { masterSession, rotateMasterSession } = await import("../src/lib/master-session");

describe("heartbeat", () => {
  test("pings on a fixed rhythm, even while frames keep arriving", () => {
    const beat = { ...newHeartbeat(0), ready: true };
    beat.lastSeen = PING_EVERY_MS - 1;
    expect(heartbeatStep(beat, PING_EVERY_MS - 1)).toBe("idle");
    expect(heartbeatStep(beat, PING_EVERY_MS)).toBe("ping");
  });

  test("an unanswered ping times out; any frame answers it", () => {
    const beat = { ...newHeartbeat(0), ready: true, lastPing: 10_000 };
    expect(heartbeatStep(beat, 10_000 + PONG_WITHIN_MS - 1)).toBe("idle");
    expect(heartbeatStep(beat, 10_000 + PONG_WITHIN_MS)).toBe("timeout");
    beat.lastSeen = 10_001;
    expect(heartbeatStep(beat, 10_000 + PONG_WITHIN_MS)).toBe("ping");
  });

  test("a long silence without an outstanding ping (throttled background tab) is not a timeout", () => {
    const beat = { ...newHeartbeat(0), ready: true, lastPing: 1_000, lastSeen: 1_500 };
    expect(heartbeatStep(beat, 600_000)).toBe("ping");
  });

  test("a socket that never gets its welcome is replaced", () => {
    const beat = newHeartbeat(0);
    expect(heartbeatStep(beat, HANDSHAKE_WITHIN_MS - 1)).toBe("idle");
    expect(heartbeatStep(beat, HANDSHAKE_WITHIN_MS)).toBe("timeout");
  });
});

describe("server clock", () => {
  test("uses the round-trip midpoint and prefers the fastest sample", () => {
    const clock = new ServerClock();
    // Local clock 5 s behind the server; a 400 ms round trip.
    clock.note(10_000 + 5_000 + 200, 10_000, 10_400);
    expect(clock.offset).toBe(5_000);
    // A slower, skewed sample does not replace it.
    clock.note(20_000 + 5_000 + 3_000, 20_000, 22_000);
    expect(clock.offset).toBe(5_000);
    // A faster one does.
    clock.note(30_000 + 4_990 + 10, 30_000, 30_020);
    expect(clock.offset).toBe(4_990);
    expect(clock.now(1_000)).toBe(5_990);
    clock.reset();
    expect(clock.offset).toBe(0);
  });

  test("ignores nonsense samples", () => {
    const clock = new ServerClock();
    clock.note(Number.NaN, 0, 10);
    clock.note(100, 10, 5);
    expect(clock.offset).toBe(0);
  });
});

describe("master session", () => {
  test("is stable per server until rotated", () => {
    const first = masterSession("server-1");
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(masterSession("server-1")).toBe(first);
    expect(masterSession("server-2")).not.toBe(first);
    const rotated = rotateMasterSession("server-1");
    expect(rotated).not.toBe(first);
    expect(masterSession("server-1")).toBe(rotated);
  });
});

const seeded = () =>
  reduceHub(emptyModel(), { type: "hub", controller: "me", bridges: [{ id: "a", name: "Alice", cover: null, devices: [], punishing: null }] }, 0);

describe("hub ballots", () => {
  test("parses the server snapshot; older servers' missing fields are empty", () => {
    expect(parseHubMessage({ type: "ballots", photos: { r1: true }, tasks: {}, reviews: { t1: false }, locks: { v1: 3600, v2: true }, punish: {} }))
      .toEqual({ type: "ballots", ballots: { photos: { r1: true }, tasks: {}, reviews: { t1: false }, locks: { v1: 3600, v2: true } }, seq: null });
    expect(parseHubMessage({ type: "ballots", ballot: 4 })).toEqual({ type: "ballots", ballots: { photos: {}, tasks: {}, reviews: {}, locks: {} }, seq: 4 });
    expect(parseHubMessage({ type: "ballots", photos: { r1: "yes" } })).toBeNull();
  });

  test("an optimistic ballot is replaced by the server's snapshot (a lost vote disappears)", () => {
    const voted = reduceHub(seeded(), { type: "ballot", seq: 1, kind: "photos", id: "r1", value: true }, 0);
    expect(voted.ballots.photos).toEqual({ r1: true });
    const confirmed = reduceHub(voted, { type: "ballots", ballots: { photos: {}, tasks: {}, reviews: {}, locks: {} }, seq: 1 }, 0);
    expect(confirmed.ballots.photos).toEqual({});
  });

  test("a snapshot older than a ballot in flight does not hide it (no flicker when changing a vote)", () => {
    const empty = { photos: {}, tasks: {}, reviews: {}, locks: {} };
    let model = reduceHub(seeded(), { type: "ballot", seq: 1, kind: "tasks", id: "t1", value: true }, 0);
    model = reduceHub(model, { type: "ballot", seq: 2, kind: "tasks", id: "t1", value: false }, 0);
    // The reply to the first vote arrives after the second was sent.
    model = reduceHub(model, { type: "ballots", ballots: { ...empty, tasks: { t1: true } }, seq: 1 }, 0);
    expect(model.ballots.tasks).toEqual({ t1: false });
    // An unnumbered snapshot (after a proposal) keeps it too.
    model = reduceHub(model, { type: "ballots", ballots: { ...empty, tasks: { t1: true } }, seq: null }, 0);
    expect(model.ballots.tasks).toEqual({ t1: false });
    model = reduceHub(model, { type: "ballots", ballots: { ...empty, tasks: { t1: false } }, seq: 2 }, 0);
    expect(model.pendingBallots).toEqual([]);
    expect(model.ballots.tasks).toEqual({ t1: false });
  });

  test("a refused ballot falls back to the server's state", () => {
    const voted = reduceHub(seeded(), { type: "ballot", seq: 7, kind: "locks", id: "v1", value: true }, 0);
    expect(parseHubMessage({ type: "error", message: "Voting has closed", ballot: 7 })).toEqual({ type: "error", message: "Voting has closed", ballot: 7 });
    expect(reduceHub(voted, { type: "error", message: "Voting has closed", ballot: 7 }, 0).ballots.locks).toEqual({});
    expect(reduceHub(voted, { type: "error", message: "other", ballot: 8 }, 0).ballots.locks).toEqual({ v1: true });
  });

  test("ballots in flight are dropped when the socket closes", () => {
    const voted = reduceHub(seeded(), { type: "ballot", seq: 3, kind: "photos", id: "r1", value: false }, 0);
    expect(reduceHub(voted, { type: "closed" }, 0).ballots.photos).toEqual({});
  });

  test("a welcome clears the ballots until the server's snapshot", () => {
    const voted = reduceHub(seeded(), { type: "ballot", seq: 1, kind: "locks", id: "v1", value: 60 }, 0);
    expect(reduceHub(voted, { type: "hub", controller: "me", bridges: [] }, 0).ballots.locks).toEqual({});
  });

  test("closing the socket drops open photo requests but keeps verdicts on screen", () => {
    let model = reduceHub(seeded(), { type: "photo.requested", request: "r1", bridge: "a", by: "x", seconds: 5, deadline: 100 }, 0);
    model = reduceHub(model, { type: "photo.requested", request: "r2", bridge: "a", by: "x", seconds: 5, deadline: 100 }, 0);
    model = reduceHub(model, { type: "photo", request: "r2", bridge: "a", url: "/p", deadline: 200 }, 0);
    model = reduceHub(model, { type: "verdict", request: "r2", result: "approved", approve: 1, reject: 0 }, 0);
    expect(parseHubMessage({ type: "closed" })).toEqual({ type: "closed" });
    const closed = reduceHub(model, { type: "closed" }, 1);
    expect(Object.keys(closed.requests)).toEqual(["r2"]);
  });
});

describe("punishment vote ballots", () => {
  const vote = { id: "v1", by: "c1", seconds: 30, candidates: ["a", "b"], counts: { a: 0, b: 0 }, voted: [], createdAt: 0, deadline: 30_000, single: false, against: 0 };
  const single = { ...vote, candidates: ["a"], counts: { a: 0 }, single: true };

  test("the server's ballot restores the pick after a reconnect", () => {
    const running = reducePunishVote(emptyPunishVote(), { type: "vote", vote });
    const event = parsePunishVoteFrame({ type: "ballots", punish: { v1: "b" } });
    expect(event).toEqual({ type: "ballots", punish: { v1: "b" }, seq: null });
    expect(reducePunishVote(running, event!).mine).toBe("b");
  });

  test("a pick the server does not have is cleared", () => {
    const picked = pickPunishCandidate(reducePunishVote(emptyPunishVote(), { type: "vote", vote }), "a");
    expect(picked.mine).toBe("a");
    expect(reducePunishVote(picked, { type: "ballots", punish: {}, seq: 0 }).mine).toBeNull();
  });

  test("a pick in flight survives an older snapshot and is dropped when refused", () => {
    const running = reducePunishVote(emptyPunishVote(), { type: "vote", vote });
    const picked = pickPunishCandidate(running, "b", 5);
    expect(reducePunishVote(picked, { type: "ballots", punish: { v1: "a" }, seq: 4 }).mine).toBe("b");
    const refused = parsePunishVoteFrame({ type: "error", message: "Voting has closed", ballot: 5 });
    expect(refused).toEqual({ type: "refused", seq: 5 });
    expect(reducePunishVote(picked, refused!).mine).toBeNull();
  });

  test("yes/no ballots map to the slave's id or spare", () => {
    const running = reducePunishVote(emptyPunishVote(), { type: "vote", vote: single });
    expect(reducePunishVote(running, { type: "ballots", punish: { v1: true }, seq: null }).mine).toBe("a");
    expect(reducePunishVote(running, { type: "ballots", punish: { v1: false }, seq: null }).mine).toBe("");
  });
});
