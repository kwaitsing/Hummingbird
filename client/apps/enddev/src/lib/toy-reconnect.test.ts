import { expect, test } from "bun:test";
import { ToyReconnector } from "./toy-reconnect";

// Fake sleep: records each delay and resolves at once; the loop yields between rounds.
const setup = (rounds: number, opts: { active?: () => boolean } = {}) => {
  const delays: number[] = [];
  let missing = true;
  let attempts = 0;
  const reconnector = new ToyReconnector({
    attempt: async () => { attempts++; if (attempts >= rounds) missing = false; },
    missing: () => missing,
    active: opts.active ?? (() => true),
    sleep: async (ms) => { delays.push(ms); },
  });
  return { reconnector, delays, attempts: () => attempts, setMissing: (v: boolean) => { missing = v; } };
};
const settle = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };

test("backs off from 2 s to a 30 s cap until the toy is back", async () => {
  const run = setup(7);
  run.reconnector.kick();
  await settle();
  expect(run.delays).toEqual([2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  expect(run.attempts()).toBe(7);
  expect(run.reconnector.busy).toBe(false);
});

test("one loop at a time; a later kick restarts from 2 s", async () => {
  const run = setup(2);
  run.reconnector.kick();
  run.reconnector.kick();
  await settle();
  expect(run.delays).toEqual([2000, 4000]);
  run.setMissing(true);
  run.reconnector.kick();
  await settle();
  expect(run.delays.slice(2, 3)).toEqual([2000]);
});

test("does nothing while inactive (not paired) and stops when it becomes inactive", async () => {
  let active = false;
  const run = setup(100, { active: () => active });
  run.reconnector.kick();
  await settle();
  expect(run.delays).toEqual([]);
  active = true;
  run.reconnector.kick();
  await Promise.resolve();
  active = false;
  await settle();
  expect(run.attempts()).toBeLessThanOrEqual(1);
  expect(run.reconnector.busy).toBe(false);
});

test("attempt errors do not stop the loop", async () => {
  let attempts = 0;
  const reconnector = new ToyReconnector({
    attempt: async () => { attempts++; throw new Error("scan failed"); },
    missing: () => attempts < 3,
    active: () => true,
    sleep: async () => {},
  });
  reconnector.kick();
  await settle();
  expect(attempts).toBe(3);
});
