import { describe, expect, test } from "bun:test";
import type { HubBridge } from "../src/lib/hub-state";

Object.assign(globalThis, { __APP_VERSION__: "test@b01" });
const hub = await import("../src/lib/hub-state");
const { emptyModel, hubToast, imageUrlFor, parseHubMessage, pendingFor, pruneHub, reduceHub, visiblePhotos, VERDICT_MS } = hub;

const KEY = "0123456789abcdef0123456789abcdef";
const bridge = (id: string, name: string, extra: Partial<HubBridge> = {}) => ({
  id,
  name,
  cover: null,
  devices: [{ index: 0, name: "Edge" }],
  punishing: null,
  ...extra,
});

const seeded = () => {
  const start = reduceHub(emptyModel(), { type: "hub", controller: "ctl-1", bridges: [bridge("a", "Alice"), bridge("b", "Bob")] }, 0);
  return start;
};

describe("parseHubMessage", () => {
  test("accepts every server frame and decodes strings", () => {
    expect(parseHubMessage('{"type":"pong"}')).toEqual({ type: "pong" });
    expect(parseHubMessage({ type: "bridge.removed", id: "a" })).toEqual({ type: "bridge.removed", id: "a" });
    expect(parseHubMessage({ type: "punish", bridge: "a", until: 5 })).toEqual({ type: "punish", bridge: "a", until: 5 });
    expect(parseHubMessage({ type: "punish.end", bridge: "a" })).toEqual({ type: "punish.end", bridge: "a" });
    expect(parseHubMessage({ type: "error", message: "nope" })).toEqual({ type: "error", message: "nope" });
    expect(parseHubMessage({ type: "photo.rejected", request: "r", reason: "timeout" })).toEqual({ type: "photo.rejected", request: "r", reason: "timeout" });
    expect(parseHubMessage({ type: "verdict", request: "r", result: "rejected", approve: 1, reject: 2 })?.type).toBe("verdict");
    expect(parseHubMessage({ type: "vote", request: "r", approve: 0, reject: 3 })).toEqual({ type: "vote", request: "r", approve: 0, reject: 3 });
  });

  test("parses the full bridge shape, including nullable cover and punishing", () => {
    const parsed = parseHubMessage({
      type: "hub",
      controller: "c",
      bridges: [{ id: "a", name: "Alice", cover: "/control/k/cover/a?v=2", devices: [{ index: 3, name: "Edge" }], punishing: 99 }],
    });
    expect(parsed).toEqual({
      type: "hub",
      controller: "c",
      bridges: [{ id: "a", name: "Alice", cover: "/control/k/cover/a?v=2", devices: [{ index: 3, name: "Edge" }], punishing: 99 }],
    });
  });

  test("rejects malformed frames instead of guessing", () => {
    expect(parseHubMessage("not json")).toBeNull();
    expect(parseHubMessage([])).toBeNull();
    expect(parseHubMessage({ type: "unknown" })).toBeNull();
    expect(parseHubMessage({ type: "photo.rejected", request: "r", reason: "later" })).toBeNull();
    expect(parseHubMessage({ type: "bridge", bridge: { id: "a", name: "A", cover: 5, devices: [], punishing: null } })).toBeNull();
    expect(parseHubMessage({ type: "bridge", bridge: { id: "a", name: "A", cover: null, devices: [{ index: "0", name: "x" }], punishing: null } })).toBeNull();
    expect(parseHubMessage({ type: "photo.requested", request: "r", bridge: "a", by: "c", seconds: "30", deadline: 1 })).toBeNull();
    expect(parseHubMessage({ type: "hub", controller: "c", bridges: [{ id: "a" }] })).toBeNull();
  });
});

describe("descriptions", () => {
  test("the hub description comes with the hub frame and hub.name; older frames keep it", () => {
    const welcome = parseHubMessage({ type: "hub", controller: "c", bridges: [], name: "Group", description: "Rules" });
    expect(welcome).toEqual({ type: "hub", controller: "c", bridges: [], name: "Group", description: "Rules" });
    let model = reduceHub(emptyModel(), welcome!, 0);
    expect(model.description).toBe("Rules");
    model = reduceHub(model, parseHubMessage({ type: "hub.name", name: "Group", description: "" })!, 0);
    expect(model.description).toBe("");
    model = reduceHub(model, parseHubMessage({ type: "hub.name", name: "Renamed" })!, 0);
    expect(model).toMatchObject({ name: "Renamed", description: "" });
    expect(parseHubMessage({ type: "hub.name", name: "Group", description: 7 })).toBeNull();
  });

  test("a slave's description is parsed with its bridge", () => {
    const parsed = parseHubMessage({ type: "bridge", bridge: bridge("a", "Alice", { description: "Likes tasks" }) });
    expect(parsed).toMatchObject({ bridge: { description: "Likes tasks" } });
    expect(parseHubMessage({ type: "bridge", bridge: bridge("a", "Alice") })).not.toHaveProperty("bridge.description");
    expect(parseHubMessage({ type: "bridge", bridge: { ...bridge("a", "Alice"), description: 1 } })).toBeNull();
  });
});

describe("reduceHub", () => {
  test("hub frame replaces the whole model and clears requests", () => {
    const withRequest = reduceHub(seeded(), { type: "photo.requested", request: "r1", bridge: "a", by: "ctl-1", seconds: 30, deadline: 100 }, 0);
    expect(Object.keys(withRequest.requests)).toEqual(["r1"]);
    const reset = reduceHub(withRequest, { type: "hub", controller: "ctl-2", bridges: [bridge("c", "Cy")] }, 0);
    expect(reset.controller).toBe("ctl-2");
    expect(reset.bridges.map((b) => b.id)).toEqual(["c"]);
    expect(reset.requests).toEqual({});
  });

  test("bridge upserts in place and keeps the server order for new bridges", () => {
    const model = reduceHub(seeded(), { type: "bridge", bridge: bridge("a", "Alice 2") }, 0);
    expect(model.bridges.map((b) => [b.id, b.name])).toEqual([["a", "Alice 2"], ["b", "Bob"]]);
    const added = reduceHub(model, { type: "bridge", bridge: bridge("z", "Zed") }, 0);
    expect(added.bridges.map((b) => b.id)).toEqual(["a", "b", "z"]);
  });

  test("bridge.removed drops the bridge and its requests", () => {
    const model = reduceHub(seeded(), { type: "photo.requested", request: "r1", bridge: "a", by: "x", seconds: 5, deadline: 100 }, 0);
    const after = reduceHub(model, { type: "bridge.removed", id: "a" }, 0);
    expect(after.bridges.map((b) => b.id)).toEqual(["b"]);
    expect(after.requests).toEqual({});
  });

  test("request lifecycle: asking → voting with live tally → verdict → pruned", () => {
    let model = reduceHub(seeded(), { type: "photo.requested", request: "r1", bridge: "a", by: "ctl-1", seconds: 30, deadline: 1000 }, 0);
    expect(model.requests.r1).toMatchObject({ phase: "asking", seconds: 30, deadline: 1000, url: null });
    expect(pendingFor(model.requests, "a")?.id).toBe("r1");
    model = reduceHub(model, { type: "photo", request: "r1", bridge: "a", url: "/control/k/photo/r1", deadline: 2000 }, 1000);
    expect(model.requests.r1).toMatchObject({ phase: "voting", url: "/control/k/photo/r1", deadline: 2000, seconds: 30 });
    model = reduceHub(model, { type: "vote", request: "r1", approve: 2, reject: 1 }, 1100);
    expect(model.requests.r1).toMatchObject({ approve: 2, reject: 1 });
    model = reduceHub(model, { type: "verdict", request: "r1", result: "rejected", approve: 2, reject: 3 }, 2000);
    expect(model.requests.r1).toMatchObject({ phase: "verdict", result: "rejected", reject: 3, shownUntil: 2000 + VERDICT_MS });
    expect(pendingFor(model.requests, "a")).toBeUndefined();
    model = reduceHub(model, { type: "vote", request: "r1", approve: 9, reject: 9 }, 2100);
    expect(model.requests.r1.approve).toBe(2);
    model = reduceHub(model, { type: "pong" }, 2000 + VERDICT_MS);
    expect(model.requests.r1).toBeUndefined();
  });

  test("a photo without a prior request still starts a vote (joined mid-flight)", () => {
    const model = reduceHub(seeded(), { type: "photo", request: "r9", bridge: "b", url: "/control/k/photo/r9", deadline: 5000 }, 0);
    expect(model.requests.r9).toMatchObject({ phase: "voting", bridge: "b", seconds: null, by: "" });
  });

  test("refusals remove the request; punish sets and clears punishing", () => {
    let model = reduceHub(seeded(), { type: "photo.requested", request: "r1", bridge: "a", by: "x", seconds: 5, deadline: 100 }, 0);
    model = reduceHub(model, { type: "photo.rejected", request: "r1", reason: "rejected" }, 0);
    expect(model.requests.r1).toBeUndefined();
    model = reduceHub(model, { type: "punish", bridge: "a", until: 777 }, 0);
    expect(model.bridges.find((b) => b.id === "a")?.punishing).toBe(777);
    model = reduceHub(model, { type: "punish.end", bridge: "a" }, 0);
    expect(model.bridges.find((b) => b.id === "a")?.punishing).toBeNull();
  });

  test("events for unknown requests and bridges are ignored", () => {
    const model = seeded();
    expect(reduceHub(model, { type: "vote", request: "nope", approve: 1, reject: 0 }, 0).requests).toEqual({});
    expect(reduceHub(model, { type: "verdict", request: "nope", result: "approved", approve: 0, reject: 0 }, 0).requests).toEqual({});
    expect(reduceHub(model, { type: "punish", bridge: "zz", until: 1 }, 0).bridges).toEqual(model.bridges);
  });
});

describe("hubToast", () => {
  test("names the bridge for refusals and timeouts", () => {
    const model = reduceHub(seeded(), { type: "photo.requested", request: "r1", bridge: "b", by: "x", seconds: 5, deadline: 100 }, 0);
    expect(hubToast({ type: "photo.rejected", request: "r1", reason: "rejected" }, model)).toBe("Bob refused");
    expect(hubToast({ type: "photo.rejected", request: "r1", reason: "timeout" }, model)).toBe("Bob timed out");
    expect(hubToast({ type: "photo.rejected", request: "gone", reason: "timeout" }, model)).toBe("Slave timed out");
  });

  test("passes server errors through and is silent otherwise", () => {
    expect(hubToast({ type: "error", message: "Slave already has a pending photo request" }, seeded())).toBe("Slave already has a pending photo request");
    expect(hubToast({ type: "pong" }, seeded())).toBeNull();
    expect(hubToast({ type: "punish", bridge: "a", until: 1 }, seeded())).toBeNull();
  });

  test("translates known server errors and toasts in the current locale", async () => {
    const { getLocale, setLocale } = await import("@hummingbird/ui");
    const before = getLocale();
    setLocale("de");
    try {
      const model = reduceHub(seeded(), { type: "photo.requested", request: "r1", bridge: "b", by: "x", seconds: 5, deadline: 100 }, 0);
      expect(hubToast({ type: "photo.rejected", request: "r1", reason: "rejected" }, model)).toBe("Bob hat abgelehnt");
      expect(hubToast({ type: "error", message: "Slave not found" }, seeded())).toBe("Sklave nicht gefunden");
      expect(hubToast({ type: "error", message: "Something new" }, seeded())).toBe("Something new");
    } finally {
      setLocale(before);
    }
  });
});

describe("visible photos and pruning", () => {
  test("shows open votes and verdicts inside their window, earliest deadline first", () => {
    let model = seeded();
    model = reduceHub(model, { type: "photo", request: "late", bridge: "a", url: "/x", deadline: 9000 }, 0);
    model = reduceHub(model, { type: "photo", request: "early", bridge: "b", url: "/y", deadline: 3000 }, 0);
    model = reduceHub(model, { type: "photo.requested", request: "asking", bridge: "a", by: "x", seconds: 1, deadline: 1 }, 0);
    model = reduceHub(model, { type: "verdict", request: "late", result: "approved", approve: 1, reject: 0 }, 5000);
    expect(visiblePhotos(model.requests, 5000).map((r) => r.id)).toEqual(["early", "late"]);
    expect(visiblePhotos(model.requests, 5000 + VERDICT_MS).map((r) => r.id)).toEqual(["early"]);
  });

  test("pruneHub keeps requests without a verdict window", () => {
    const model = reduceHub(seeded(), { type: "photo.requested", request: "r", bridge: "a", by: "x", seconds: 1, deadline: 1 }, 0);
    expect(pruneHub(model, 1e12)).toBe(model);
  });
});

describe("imageUrlFor", () => {
  test("image URLs are absolute on the server origin and keep ?v=", () => {
    expect(imageUrlFor("https://example.com", `/control/${KEY}/cover/abc?v=3`)).toBe(`https://example.com/control/${KEY}/cover/abc?v=3`);
  });
});
