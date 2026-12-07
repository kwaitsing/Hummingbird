import { expect, test } from "bun:test";
import { KeepAliveController, keepAliveNotice, type KeepAliveInput } from "./keepalive";

const text = {
  title: "Slave",
  linked: (host: string) => `Connected to ${host}`,
  reconnecting: "Reconnecting…",
  replaced: "Opened elsewhere",
  toys: (count: number) => `${count} toys`,
};
const input = (over: Partial<KeepAliveInput>): KeepAliveInput => ({ paired: false, status: "unpaired", host: null, toys: 0, ...over });

test("runs while paired or holding toys", () => {
  expect(keepAliveNotice(input({}), text)).toBeNull();
  expect(keepAliveNotice(input({ toys: 2 }), text)).toEqual({ title: "Slave", text: "2 toys" });
  expect(keepAliveNotice(input({ paired: true, status: "linked", host: "hb.example" }), text)?.text).toBe("Connected to hb.example");
  expect(keepAliveNotice(input({ paired: true, status: "linked", host: "hb.example", toys: 1 }), text)?.text).toBe("Connected to hb.example · 1 toys");
  expect(keepAliveNotice(input({ paired: true, status: "disconnected", host: "hb.example" }), text)?.text).toBe("Reconnecting…");
  expect(keepAliveNotice(input({ paired: true, status: "connecting", host: "hb.example", toys: 3 }), text)?.text).toBe("Reconnecting… · 3 toys");
  expect(keepAliveNotice(input({ paired: true, status: "replaced", host: "hb.example" }), text)?.text).toBe("Opened elsewhere");
});

test("starts once, updates on change, stops when no longer needed", async () => {
  const calls: string[] = [];
  const controller = new KeepAliveController({
    start: async (o) => { calls.push(`start:${o.text}:${o.stopLabel}`); },
    update: async (o) => { calls.push(`update:${o.text}`); },
    stop: async () => { calls.push("stop"); },
  }, () => "Stop");
  await controller.apply(null);
  await controller.apply({ title: "Slave", text: "a" });
  await controller.apply({ title: "Slave", text: "a" });
  await controller.apply({ title: "Slave", text: "b" });
  expect(controller.active).toBe(true);
  await controller.apply(null);
  await controller.apply(null);
  expect(calls).toEqual(["start:a:Stop", "update:b", "stop"]);
  expect(controller.active).toBe(false);
});

test("a failed start is retried on the next change", async () => {
  let fail = true;
  const calls: string[] = [];
  const controller = new KeepAliveController({
    start: async (o) => { calls.push(`start:${o.text}`); if (fail) throw new Error("denied"); },
    update: async () => { calls.push("update"); },
    stop: async () => { calls.push("stop"); },
  }, () => "Stop");
  await controller.apply({ title: "Slave", text: "a" });
  fail = false;
  await controller.apply({ title: "Slave", text: "b" });
  expect(calls).toEqual(["start:a", "start:b"]);
});
