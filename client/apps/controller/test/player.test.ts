import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { Pattern } from "../src/lib/patterns";

Object.assign(globalThis, { __APP_VERSION__: "test@b01" });
const { createPlayer } = await import("../src/lib/player");
const pattern: Pattern = { id: "ramp", name: "Ramp", builtin: false, duration: 1000, points: [{ t: 0, v: 0 }, { t: 1000, v: 1 }], loop: false, interpolation: "linear", createdAt: 0 };
describe("player scheduler", () => {
  afterEach(() => { clock?.mockRestore(); interval?.mockRestore(); clear?.mockRestore(); });
  let clock: ReturnType<typeof spyOn> | undefined;
  let interval: ReturnType<typeof spyOn> | undefined;
  let clear: ReturnType<typeof spyOn> | undefined;
  const fakeClock = () => {
    let now = 0;
    let callback = () => {};
    clock = spyOn(performance, "now").mockImplementation(() => now);
    interval = spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms: number) => { expect(ms).toBe(50); callback = fn; return 1 as never; }) as typeof setInterval);
    clear = spyOn(globalThis, "clearInterval").mockImplementation(() => {});
    return (elapsed: number) => { now += elapsed; callback(); };
  };
  test("samples elapsed time, speed and completion", () => {
    const advance = fakeClock(); const values: number[] = [];
    const player = createPlayer((_key, value) => values.push(value), () => {});
    player.play("a", pattern, 2);
    advance(250);
    expect(values.at(-1)).toBeCloseTo(0.5);
    advance(250);
    expect(values.at(-1)).toBe(0);
    expect(player.active.size).toBe(0);
  });
  test("loops, supports independent targets, clamps speed", () => {
    const advance = fakeClock(); const values = new Map<string, number>();
    const player = createPlayer((key, value) => values.set(key, value), () => {});
    player.play("a", pattern, 8, true); player.play("b", pattern, 0.01, true);
    advance(300);
    expect(values.get("a")).toBeCloseTo(0.2);
    expect(values.get("b")).toBeCloseTo(0.075);
  });
  test("cancelAll cancels scheduler before stop command and never emits later values", () => {
    const advance = fakeClock(); const events: string[] = [];
    const player = createPlayer(() => events.push("output"), () => {});
    player.play("a", pattern);
    player.cancelAll(); events.push("stop command");
    advance(200);
    expect(events).toEqual(["output", "stop command"]);
    expect(clear).toHaveBeenCalled();
  });
});

describe("player cancel", () => {
  test("ends a pattern without sending a level", () => {
    const values: number[] = [];
    let changes = 0;
    const player = createPlayer((_key, value) => values.push(value), () => { changes++; });
    player.play("a", pattern, 1);
    const sent = values.length;
    player.cancel("a");
    expect(player.active.size).toBe(0);
    expect(values.length).toBe(sent);
    expect(changes).toBe(2);
    player.cancel("a");
    expect(changes).toBe(2);
    player.cancelAll();
  });
});
