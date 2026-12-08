import { describe, expect, test } from "bun:test";

Object.assign(globalThis, { __APP_VERSION__: "test@b01" });
const { batteryPercent, controlUrl, decodeFrame, httpOrigin, levelToValue, parseDevices, parseWelcome, ReadTracker } = await import("../src/lib/control");

const KEY = "0123456789abcdef0123456789abcdef";
const device = {
  index: 3,
  name: "Alice · Edge",
  bridge: "a1b2c3d4",
  features: [
    { index: 0, description: "", output: { vibrate: { value: [0, 20] } } },
    { index: 1, description: "", output: { hw_position_with_duration: { value: [0, 100], duration: [0, 1000] } } },
    { index: 2, description: "battery", input: { battery: { command: ["Read"], value: [[0, 100]] } } },
  ],
};

describe("frames", () => {
  test("parses a hub welcome with devices and bridges", () => {
    const welcome = parseWelcome({ type: "welcome", v: 1, kind: "hub", controller: "c1", config: "5.57", devices: [device], bridges: [] });
    expect(welcome).toEqual({ kind: "hub", controller: "c1", devices: [device], bridges: [] } as never);
  });

  test("an older direct welcome has a null bridge and no bridges list", () => {
    const welcome = parseWelcome({ type: "welcome", v: 1, kind: "direct", controller: "c1", devices: [{ ...device, bridge: null }] });
    expect(welcome?.devices[0]?.bridge).toBeNull();
    expect(welcome && "bridges" in welcome).toBe(false);
  });

  test("a direct welcome (a hub limited to one slave) carries its bridges, and no channel description", () => {
    const bridges = [{ id: "a1b2c3d4", name: "Alice", cover: "/control/k/cover/a1b2c3d4?v=1", devices: [], punishing: null }];
    const welcome = parseWelcome({ type: "welcome", v: 1, kind: "direct", controller: "c1", devices: [], description: "ignored", bridges });
    expect(welcome).toMatchObject({ kind: "direct", bridges });
    expect(welcome?.description).toBeUndefined();
  });

  test("rejects other versions, kinds and malformed devices", () => {
    expect(parseWelcome({ type: "welcome", v: 2, kind: "direct", controller: "c", devices: [] })).toBeNull();
    expect(parseWelcome({ type: "welcome", v: 1, kind: "other", controller: "c", devices: [] })).toBeNull();
    expect(parseDevices([{ ...device, features: [{ index: 0, output: { vibrate: { value: [5, 1] } } }] }])).toBeNull();
    expect(parseDevices([{ ...device, bridge: 7 }])).toBeNull();
    expect(parseDevices("nope")).toBeNull();
  });

  test("decodes only JSON objects", () => {
    expect(decodeFrame('{"type":"pong"}')).toEqual({ type: "pong" });
    expect(decodeFrame("[1]")).toBeNull();
    expect(decodeFrame("{")).toBeNull();
    expect(decodeFrame(42)).toBeNull();
  });
});

describe("addresses", () => {
  test("canonical control URL, also for saved /buttplug links", () => {
    expect(controlUrl(`https://example.com/control/${KEY}`)).toBe(`wss://example.com/control/${KEY}`);
    expect(controlUrl(`ws://127.0.0.1:3000/buttplug/${KEY}`)).toBe(`ws://127.0.0.1:3000/control/${KEY}`);
    expect(controlUrl(`wss://example.com/device/${KEY}`)).toBeNull();
  });

  test("http origin keeps the port", () => {
    expect(httpOrigin(`wss://example.com/control/${KEY}`)).toBe("https://example.com");
    expect(httpOrigin(`ws://127.0.0.1:3100/control/${KEY}`)).toBe("http://127.0.0.1:3100");
  });
});

describe("values", () => {
  test("levels map onto the configured range and clamp", () => {
    expect(levelToValue([0, 20], 0.5)).toBe(10);
    expect(levelToValue([37, 42], 0.5)).toBe(40);
    expect(levelToValue([0, 20], 2)).toBe(20);
    expect(levelToValue([0, 20], -1)).toBe(0);
    expect(levelToValue([-20, 20], 1)).toBe(20);
  });

  test("battery percent uses the sensor range", () => {
    expect(batteryPercent(87, [0, 100])).toBe(87);
    expect(batteryPercent(5, [0, 10])).toBe(50);
    expect(batteryPercent(5, [5, 5])).toBe(0);
  });
});

describe("ReadTracker", () => {
  test("matches replies by req and rejects errors", async () => {
    const reads = new ReadTracker();
    const sent: number[] = [];
    const first = reads.start(req => sent.push(req));
    const second = reads.start(req => sent.push(req));
    expect(sent).toEqual([1, 2]);
    expect(reads.answer({ type: "input.reading", req: 2, value: [50] })).toBe(true);
    expect(reads.answer({ type: "input.error", req: 1, message: "timeout" })).toBe(true);
    expect(reads.answer({ type: "input.reading", req: 1, value: [1] })).toBe(false);
    expect(reads.answer({ type: "devices", devices: [] })).toBe(false);
    await expect(second).resolves.toEqual([50]);
    await expect(first).rejects.toThrow("timeout");
  });

  test("times out and fails everything on disconnect", async () => {
    const reads = new ReadTracker();
    const slow = reads.start(() => {}, 5);
    await expect(slow).rejects.toThrow("Input read timeout");
    const pending = reads.start(() => {});
    reads.failAll("Disconnected");
    await expect(pending).rejects.toThrow("Disconnected");
  });
});
