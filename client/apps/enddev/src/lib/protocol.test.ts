import { describe, expect, test } from "bun:test";
import type { DeviceFeature } from "buttplug";
import { mapFeatures, outputCommand, MAX_FEATURES, MAX_MESSAGE_BYTES, parseLinkMessage, snake } from "./protocol";

const feature = (index: number, overrides: Partial<DeviceFeature> = {}): DeviceFeature => ({ FeatureIndex: index, FeatureDescriptor: "Motor", Output: {}, Input: {}, ...overrides });

describe("feature mapping", () => {
  test("converts output and input metadata, indices and descriptions", () => {
    const result = mapFeatures({ 3: feature(3, { Output: { HwPositionWithDuration: { Value: [0, 100], Duration: [0, 500] as unknown as number } } }), 1: feature(1, { Input: { Battery: { Value: [[0, 100]] as unknown as number[], Command: ["Read"] as never } } }) });
    expect(result).toEqual([{ index: 1, description: "Motor", input: { battery: { command: ["Read"], value: [[0, 100]] } } }, { index: 3, description: "Motor", output: { hw_position_with_duration: { value: [0, 100], duration: [0, 500] } } }]);
  });
  test("handles acronyms and snake case boundaries", () => {
    expect(snake("HwPositionWithDuration")).toBe("hw_position_with_duration");
    expect(snake("RSSI")).toBe("rssi");
    expect(snake("RSSILevel")).toBe("rssi_level");
  });
  test("caps features and description, omits unsupported outputs", () => {
    const input = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [i, feature(i, { FeatureDescriptor: "x".repeat(150), Output: { Inflate: { Value: [0, 5] } } })]));
    const mapped = mapFeatures(input);
    expect(mapped).toHaveLength(MAX_FEATURES);
    expect(mapped[0]?.description).toHaveLength(128);
    expect(mapped[0]?.output).toBeUndefined();
  });
});

describe("device protocol validation", () => {
  const encode = (v: unknown) => JSON.stringify(v);
  test("accepts protocol messages and integer steps including negative values", () => {
    for (const m of [{ type: "welcome", v: 1 }, { type: "output", id: "toy", feature: 0, output: "rotate", value: -8 }, { type: "stop" }, { type: "input.read", id: "toy", feature: 2, input: "battery", req: 7 }, { type: "scan.start" }]) expect(parseLinkMessage(encode(m))).toEqual(m);
  });
  test("rejects malformed, oversized and invalid messages", () => {
    for (const m of ["{", "[]", encode({ type: "welcome", v: 2 }), encode({ type: "output", id: "x".repeat(129), feature: 0, output: "vibrate", value: 1 }), encode({ type: "output", id: "toy", feature: 0, output: "vibrate", value: 1.5 }), encode({ type: "input.read", id: "toy", feature: 0, input: "battery" }), encode({ type: "stop", id: "" }), encode({ type: "nope" }), encode({ type: "ping", padding: "x".repeat(MAX_MESSAGE_BYTES) })]) expect(parseLinkMessage(m)).toBeNull();
    expect(parseLinkMessage(new Uint8Array())).toBeNull();
  });
  test("counts UTF-8 bytes, not characters", () => {
    expect(parseLinkMessage(encode({ type: "ping", padding: "é".repeat(33000) }))).toBeNull();
  });
});

describe("controller message", () => {
  const key = "0123456789abcdef0123456789abcdef";
  const encode = (v: unknown) => JSON.stringify(v);
  test("accepts a key with an http(s) app URL or a null app", () => {
    for (const m of [
      { type: "controller", key, app: null },
      { type: "controller", key, app: "https://controller.example.com" },
      { type: "controller", key: key.toUpperCase(), app: "http://127.0.0.1:5173" },
      { type: "controller", key, app: `https://example.com/${"a".repeat(512 - "https://example.com/".length)}` },
    ]) expect(parseLinkMessage(encode(m))).toEqual(m);
  });
  test("accepts an app URL of exactly 512 characters", () => {
    const app = `https://example.com/${"a".repeat(512 - "https://example.com/".length)}`;
    expect(app).toHaveLength(512);
    expect(parseLinkMessage(encode({ type: "controller", key, app }))).not.toBeNull();
  });
  test("rejects keys that are not 32 hex characters", () => {
    for (const bad of ["", "0123", key.slice(1), `${key}0`, `${key.slice(1)}g`, `${key.slice(1)}-`]) {
      expect(parseLinkMessage(encode({ type: "controller", key: bad, app: null }))).toBeNull();
    }
    expect(parseLinkMessage(encode({ type: "controller", app: null }))).toBeNull();
    expect(parseLinkMessage(encode({ type: "controller", key: 12, app: null }))).toBeNull();
  });
  test("rejects app values that are not null or http(s) URLs", () => {
    for (const app of ["javascript:alert(1)", "ftp://example.com", "/relative", "controller.example.com", "", 42, true]) {
      expect(parseLinkMessage(encode({ type: "controller", key, app }))).toBeNull();
    }
    expect(parseLinkMessage(encode({ type: "controller", key }))).toBeNull();
    expect(parseLinkMessage(encode({ type: "controller", key, app: `https://example.com/${"a".repeat(513)}` }))).toBeNull();
  });
});

describe("hub messages", () => {
  const encode = (v: unknown) => JSON.stringify(v);
  test("accepts welcome with and without a bridge id", () => {
    for (const m of [{ type: "welcome", v: 1 }, { type: "welcome", v: 1, bridge: "0a1b2c3d", bridgeHttp: "a".repeat(64), config: "5.57" }]) expect(parseLinkMessage(encode(m))).toEqual(m);
  });
  test("accepts a direct welcome with a private HTTP ID", () => {
    const m = { type: "welcome", v: 1, bridgeHttp: "a".repeat(64) };
    expect(parseLinkMessage(encode(m))).toEqual(m);
    expect(parseLinkMessage(encode({ ...m, bridgeHttp: "short" }))).toBeNull();
  });
  test("requires a strong private HTTP ID on hub welcomes", () => {
    for (const bridgeHttp of [undefined, null, "", "0a1b2c3d", "g".repeat(64), 123]) {
      expect(parseLinkMessage(encode({ type: "welcome", v: 1, bridge: "0a1b2c3d", bridgeHttp }))).toBeNull();
    }
  });
  test("accepts the hub description on welcome and hub.name, up to 500 code points", () => {
    for (const m of [
      { type: "welcome", v: 1, bridge: "0a1b2c3d", bridgeHttp: "a".repeat(64), name: "Group", description: "" },
      { type: "welcome", v: 1, bridge: "0a1b2c3d", bridgeHttp: "a".repeat(64), name: "Group", description: "🍑".repeat(500) },
      { type: "hub.name", name: "Group", description: "Rules\nBe nice" },
      { type: "hub.name", name: "Group" },
    ]) expect(parseLinkMessage(encode(m))).toEqual(m);
    for (const description of [7, null, "x".repeat(501)]) {
      expect(parseLinkMessage(encode({ type: "hub.name", name: "Group", description }))).toBeNull();
      expect(parseLinkMessage(encode({ type: "welcome", v: 1, bridge: "0a1b2c3d", bridgeHttp: "a".repeat(64), description }))).toBeNull();
    }
  });
  test("rejects a welcome with a malformed bridge id", () => {
    for (const bridge of ["", "0a1b2c3", "0a1b2c3dd", "0A1B2C3G", 12, null]) expect(parseLinkMessage(encode({ type: "welcome", v: 1, bridge }))).toBeNull();
  });
  test("accepts photo requests, timeouts and verdicts", () => {
    for (const m of [
      { type: "photo.request", request: "9f8e7d6c5b4a3921", deadline: 1796640000000 },
      { type: "photo.timeout", request: "9f8e7d6c5b4a3921" },
      { type: "verdict", request: "9f8e7d6c5b4a3921", result: "approved" },
      { type: "verdict", request: "9f8e7d6c5b4a3921", result: "rejected" },
    ]) expect(parseLinkMessage(encode(m))).toEqual(m);
  });
  test("rejects malformed photo and verdict messages", () => {
    for (const m of [
      { type: "photo.request", request: "", deadline: 1 },
      { type: "photo.request", request: "x", deadline: -1 },
      { type: "photo.request", request: "x", deadline: 1.5 },
      { type: "photo.request", request: "x" },
      { type: "photo.request", request: "x".repeat(129), deadline: 1 },
      { type: "photo.timeout", request: 7 },
      { type: "photo.timeout" },
      { type: "verdict", request: "x", result: "maybe" },
      { type: "verdict", request: "x" },
    ]) expect(parseLinkMessage(encode(m))).toBeNull();
  });
  test("accepts every lock verdict and unlock the server sends", () => {
    for (const m of [
      { type: "lock.verdict", kind: "open", reason: "cleaning", result: "rejected" },
      { type: "lock.verdict", kind: "extend", result: "approved", seconds: 3600 },
      { type: "lock.verdict", kind: "unlock", reason: null, result: "rejected" },
      { type: "lock.verdict", kind: "unlock", reason: null, result: "approved" },
      { type: "lock.unlocked", reason: "timer" },
      { type: "lock.unlocked", reason: "vote" },
    ]) expect(parseLinkMessage(encode(m))).toEqual(m);
  });
  test("accepts punishment start and end", () => {
    expect(parseLinkMessage(encode({ type: "punish", until: 1796640030000 }))).toEqual({ type: "punish", until: 1796640030000 });
    expect(parseLinkMessage(encode({ type: "punish.end" }))).toEqual({ type: "punish.end" });
  });
  test("rejects a punishment without a valid until", () => {
    for (const until of [undefined, -5, 1.5, "1796640030000", null]) expect(parseLinkMessage(encode({ type: "punish", until }))).toBeNull();
  });
  test("bridge-to-server messages are not accepted from the server", () => {
    expect(parseLinkMessage(encode({ type: "profile", name: "Alice" }))).toBeNull();
    expect(parseLinkMessage(encode({ type: "photo.reject", request: "x" }))).toBeNull();
  });
});

describe("outputCommand", () => {
  test("uses plain numbers, as the engine's v4 schema requires", () => {
    expect(outputCommand("Vibrate", 12)).toEqual({ Vibrate: { Value: 12 } });
    expect(outputCommand("HwPositionWithDuration", 80, 500)).toEqual({ HwPositionWithDuration: { Value: 80, Duration: 500 } });
  });
});

describe("task frames", () => {
  const task = (extra: Record<string, unknown>) =>
    JSON.stringify({ type: "task", task: { id: "0123456789abcdef", text: "Water the plants", status: "assigned", assignedAt: 1, due: null, ...extra } });
  test("accept proof photo and review fields and the review statuses", () => {
    expect(parseLinkMessage(task({}))).not.toBeNull();
    for (const status of ["review", "done", "failed"]) {
      expect(parseLinkMessage(task({ status, photo: true, reviewDeadline: 1796640000000 }))).not.toBeNull();
    }
    expect(parseLinkMessage(task({ photo: false, reviewDeadline: null }))).not.toBeNull();
  });
  test("reject malformed proof fields and unknown statuses", () => {
    expect(parseLinkMessage(task({ photo: "yes" }))).toBeNull();
    expect(parseLinkMessage(task({ reviewDeadline: -1 }))).toBeNull();
    expect(parseLinkMessage(task({ status: "voting" }))).toBeNull();
  });
});
