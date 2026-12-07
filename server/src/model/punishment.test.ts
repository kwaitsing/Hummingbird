import { expect, test } from "bun:test";
import { createPunishment } from "./punishment.m";

test("punishment alternates, extends, ends and can be cancelled", () => {
  let now = 0;
  let nextId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const clock = {
    now: () => now,
    setTimeout: (callback: () => void, delay: number) => {
      const id = ++nextId;
      timers.set(id, { at: now + delay, callback });
      return id;
    },
    clearTimeout: (timer: unknown) => { timers.delete(timer as number); },
  };
  const advance = (target: number) => {
    while (true) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].callback();
    }
    now = target;
  };
  const bursts: boolean[] = [];
  let ended = 0;
  const punishment = createPunishment(clock, () => 0, active => bursts.push(active), () => ended++);
  expect(punishment.start(1)).toBe(1000);
  advance(150);
  expect(bursts).toEqual([true, false]);
  expect(punishment.start(2)).toBe(2150);
  advance(2150);
  expect(ended).toBe(1);
  expect(punishment.until()).toBe(0);
  punishment.start(1);
  punishment.cancel();
  advance(4000);
  expect(ended).toBe(1);
});
