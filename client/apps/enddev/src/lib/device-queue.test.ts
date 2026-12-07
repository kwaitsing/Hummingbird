import { expect, test } from "bun:test";
import { commandGap, DeviceQueue } from "./device-queue";

test("rapid changes keep only the latest pending value and never overlap", async () => {
  const queue = new DeviceQueue(5);
  const sent: number[] = [];
  let finish!: () => void;
  const first = queue.submit("motor", async () => {
    sent.push(1);
    await new Promise<void>(resolve => { finish = resolve; });
  });
  const obsolete = queue.submit("motor", async () => { sent.push(2); });
  const latest = queue.submit("motor", async () => { sent.push(3); });
  expect(await obsolete).toBe(false);
  expect(sent).toEqual([1]);
  finish();
  expect(await first).toBe(true);
  expect(await latest).toBe(true);
  expect(sent).toEqual([1, 3]);
  queue.dispose();
});

test("stop flushes pending motion and precedes new commands", async () => {
  const queue = new DeviceQueue(5);
  const sent: string[] = [];
  let finish!: () => void;
  const first = queue.submit("motor", async () => {
    await new Promise<void>(resolve => { finish = resolve; });
    sent.push("first");
  });
  const obsolete = queue.submit("motor", async () => { sent.push("obsolete"); });
  const stop = queue.stop(async () => { sent.push("stop"); });
  const next = queue.submit("motor", async () => { sent.push("next"); });
  finish();
  await Promise.all([first, stop, next]);
  expect(await obsolete).toBe(false);
  expect(sent).toEqual(["first", "stop", "next"]);
  queue.dispose();
});

test("disconnect discards pending commands", async () => {
  const queue = new DeviceQueue(200);
  await queue.submit("motor", async () => {});
  let sent = false;
  const pending = queue.submit("motor", async () => { sent = true; });
  queue.dispose();
  expect(await pending).toBe(false);
  expect(sent).toBe(false);
  expect(commandGap("Roselex Device")).toBe(200);
  expect(commandGap("Other", 300)).toBe(300);
});

test("pacing uses the injected delay and ignores waits cut short by stop", async () => {
  const waits: Array<{ ms: number; wake: () => void }> = [];
  const queue = new DeviceQueue(100, (ms) => new Promise<void>((wake) => { waits.push({ ms, wake }); }));
  const sent: string[] = [];
  await queue.submit("motor", async () => { sent.push("a"); });
  const second = queue.submit("motor", async () => { sent.push("b"); });
  expect(waits.length).toBe(1);
  expect(waits[0]!.ms).toBeGreaterThan(0);
  expect(waits[0]!.ms).toBeLessThanOrEqual(100);
  // Stop skips the gap; the pending wait then ends without sending anything twice.
  await queue.stop(async () => { sent.push("stop"); });
  expect(await second).toBe(false);
  waits[0]!.wake();
  await Promise.resolve();
  expect(sent).toEqual(["a", "stop"]);
  queue.dispose();
});
