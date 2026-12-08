import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// End-to-end: a real server process, one end device and one controller, both over WebSocket.

const TOKEN = "test-token";
const PORT = 31000 + Math.floor(Math.random() * 2000);
const HTTP = `http://127.0.0.1:${PORT}`;
const WS = `ws://127.0.0.1:${PORT}`;

type Frame = Record<string, unknown>;

// A WebSocket with an awaitable queue of incoming JSON frames.
class Peer {
  private queue: Frame[] = [];
  private waiters: ((frame: Frame) => void)[] = [];
  closed: Promise<CloseEvent>;
  private constructor(readonly ws: WebSocket) {
    ws.onmessage = event => {
      const frame = JSON.parse(String(event.data)) as Frame;
      const waiter = this.waiters.shift();
      if (waiter) waiter(frame);
      else this.queue.push(frame);
    };
    this.closed = new Promise(resolve => (ws.onclose = resolve));
  }
  static open = (url: string) =>
    new Promise<Peer>((resolve, reject) => {
      const ws = new WebSocket(url);
      const peer = new Peer(ws);
      ws.onopen = () => resolve(peer);
      ws.onerror = () => reject(new Error(`cannot open ${url}`));
    });
  send = (frame: Frame) => this.ws.send(JSON.stringify(frame));
  next = (timeoutMs = 2000) =>
    new Promise<Frame>((resolve, reject) => {
      const queued = this.queue.shift();
      if (queued) {
        resolve(queued);
        return;
      }
      const timer = setTimeout(() => reject(new Error("no frame")), timeoutMs);
      this.waiters.push(frame => {
        clearTimeout(timer);
        resolve(frame);
      });
    });
  // Skips frames until one of the given type arrives.
  expect = async (type: string) => {
    for (;;) {
      const frame = await this.next();
      if (frame.type === type) return frame;
    }
  };
  close = () => this.ws.close();
}

const api = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${HTTP}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return ((await response.json()) as { data: Record<string, unknown> }).data;
};

const FEATURES = [
  { index: 0, description: "", output: { vibrate: { value: [0, 20] } } },
  { index: 1, description: "", output: { hw_position_with_duration: { value: [0, 100], duration: [0, 1000] } } },
  { index: 2, description: "battery", input: { battery: { command: ["Read"], value: [[0, 100]] } } },
];

let server: ReturnType<typeof Bun.spawn>;
let dataDir: string;

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "hummingbird-control-"));
  server = Bun.spawn(["bun", "run", "src/index.ts"], {
    cwd: join(import.meta.dir, "../.."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", ADMIN_TOKEN: TOKEN, DB_PATH: join(dataDir, "db.sqlite") },
    stdout: "ignore",
    stderr: "inherit",
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if ((await fetch(`${HTTP}/healthz`)).ok) return;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(50);
  }
  throw new Error("server did not start");
});

afterAll(() => {
  server?.kill();
  rmSync(dataDir, { recursive: true, force: true });
});

const linkDevice = async (deviceKey: string) => {
  const device = await Peer.open(`${WS}/device/${deviceKey}`);
  device.send({ type: "hello", v: 1, agent: "test-device" });
  await device.expect("welcome");
  device.send({ type: "device.add", id: "toy", protocol: "custom", name: "Test Toy", features: FEATURES });
  await device.expect("device.added");
  return device;
};

const helloController = async (controllerKey: string) => {
  const controller = await Peer.open(`${WS}/control/${controllerKey}`);
  controller.send({ type: "hello", v: 1, agent: "test-controller" });
  return { controller, welcome: await controller.expect("welcome") };
};

describe("Hummingbird controller protocol", () => {
  test("private bridge HTTP IDs isolate slaves from Masters and other slaves", async () => {
    const channel = await api("POST", "/channels", { name: "private bridges", kind: "hub" });
    const peers: Peer[] = [];
    const join = async () => {
      const peer = await Peer.open(`${WS}/device/${channel.deviceKey}`);
      peers.push(peer);
      peer.send({ type: "hello", v: 1, agent: "test" });
      const welcome = await peer.expect("welcome");
      return { peer, id: String(welcome.bridge), secret: String(welcome.bridgeHttp) };
    };
    const path = (id: string, suffix: string) => `${HTTP}/bridge/${channel.deviceKey}/${id}/${suffix}`;
    const image = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const put = (id: string, suffix: string) => fetch(path(id, suffix), {
      method: "PUT", headers: { "content-type": "image/jpeg" }, body: image,
    });
    try {
      const alice = await join();
      const bob = await join();
      expect(alice.secret).toMatch(/^[0-9a-f]{64}$/);
      expect(alice.secret).not.toBe(bob.secret);
      alice.peer.send({ type: "profile", name: "Alice" });
      expect((await put(alice.secret, "cover")).status).toBe(200);

      // Knowing every public ID and the shared join key grants no Slave HTTP access.
      for (const id of [alice.id, bob.id, "0".repeat(64)]) {
        for (const suffix of ["cover", "lock", "task/unknown", "photo/unknown"]) {
          expect((await put(id, suffix)).status).toBe(404);
        }
        for (const suffix of ["lock", "task/unknown"]) {
          expect((await fetch(path(id, suffix))).status).toBe(404);
        }
        expect((await fetch(path(id, "cover"), { method: "DELETE" })).status).toBe(404);
      }
      const master = await helloController(String(channel.controllerKey));
      peers.push(master.controller);
      expect(JSON.stringify(master.welcome)).not.toContain(alice.secret);
      expect(JSON.stringify(master.welcome)).not.toContain(bob.secret);
      const state = await api("GET", "/state");
      expect(JSON.stringify(state)).not.toContain(alice.secret);
      expect(JSON.stringify(state)).not.toContain(bob.secret);

      // Bob's private capability only addresses Bob, even with Alice's public ID appended.
      expect((await put(`${bob.secret}/${alice.id}`, "cover")).status).toBe(404);
      expect((await fetch(path(bob.secret, "cover"), { method: "DELETE" })).status).toBe(200);
      expect((await fetch(`${HTTP}/control/${channel.controllerKey}/cover/${alice.id}`)).status).toBe(200);

      alice.peer.send({ type: "controller.request" });
      expect(await alice.peer.expect("controller")).toMatchObject({ key: channel.controllerKey });

      await api("DELETE", `/channels/${channel.id}/bridges/${alice.id}`);
      expect((await put(alice.secret, "cover")).status).toBe(404);
      const rejoined = await join();
      expect(rejoined.secret).not.toBe(alice.secret);
      expect((await put(rejoined.secret, "cover")).status).toBe(200);
    } finally {
      for (const peer of peers) peer.close();
      await api("DELETE", `/channels/${channel.id}`);
    }
  });

  test("direct channel: welcome, output, stop, read, errors", async () => {
    const channel = await api("POST", "/channels", { name: "direct" });
    const device = await linkDevice(String(channel.deviceKey));
    const { controller, welcome } = await helloController(String(channel.controllerKey));

    expect(welcome).toMatchObject({ v: 1, kind: "direct", devices: [{ index: 0, name: "Test Toy", bridge: null }] });
    expect(welcome.bridges).toBeUndefined();
    const index = (welcome.devices as { index: number }[])[0]!.index;

    controller.send({ type: "output", index, feature: 0, output: "vibrate", value: 12 });
    expect(await device.expect("output")).toEqual({ type: "output", id: "toy", feature: 0, output: "vibrate", value: 12 });

    controller.send({ type: "output", index, feature: 1, output: "hw_position_with_duration", value: 80, duration: 500 });
    expect(await device.expect("output")).toMatchObject({ output: "hw_position_with_duration", value: 80, duration: 500 });

    controller.send({ type: "output", index, feature: 0, output: "vibrate", value: 21 });
    expect(await controller.expect("error")).toMatchObject({ code: "bad_message", ref: "output" });
    controller.send({ type: "output", index: 99, feature: 0, output: "vibrate", value: 1 });
    expect(await controller.expect("error")).toMatchObject({ code: "not_found", ref: "output" });
    controller.send({ type: "output", index, feature: 0, output: "vibrate", value: 1, duration: 5 });
    expect(await controller.expect("error")).toMatchObject({ code: "bad_message" });

    controller.send({ type: "stop", index });
    expect(await device.expect("stop")).toEqual({ type: "stop", id: "toy" });

    controller.send({ type: "input.read", req: 5, index, feature: 2, input: "battery" });
    const read = await device.expect("input.read");
    device.send({ type: "input.reading", req: read.req, id: "toy", feature: 2, input: "battery", value: [87] });
    expect(await controller.expect("input.reading")).toEqual({
      type: "input.reading",
      req: 5,
      index,
      feature: 2,
      input: "battery",
      value: [87],
    });

    controller.send({ type: "photo.request", bridge: "x", seconds: 1 });
    expect(await controller.expect("error")).toMatchObject({ code: "unsupported", ref: "photo.request" });

    // Device changes push a full list.
    device.send({ type: "device.remove", id: "toy" });
    expect(await controller.expect("devices")).toEqual({ type: "devices", devices: [] });

    // The last controller leaving stops the toys.
    controller.close();
    expect(await device.expect("stop")).toEqual({ type: "stop" });
    device.close();
  });

  test("handshake is required", async () => {
    const channel = await api("POST", "/channels", { name: "handshake" });
    const controller = await Peer.open(`${WS}/control/${channel.controllerKey}`);
    controller.send({ type: "output", index: 0, feature: 0, output: "vibrate", value: 1 });
    expect((await controller.closed).code).toBe(4003);
  });

  test("hub channel: welcome carries bridges and devices name their bridge", async () => {
    const channel = await api("POST", "/channels", { name: "hub", kind: "hub" });
    const bridge = await Peer.open(`${WS}/device/${channel.deviceKey}`);
    bridge.send({ type: "hello", v: 1, agent: "test-bridge" });
    const bridgeWelcome = await bridge.expect("welcome");
    const bridgeId = String(bridgeWelcome.bridge);
    const bridgeHttp = String(bridgeWelcome.bridgeHttp);
    bridge.send({ type: "profile", name: "Alice" });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
    const cover = await fetch(`${HTTP}/bridge/${channel.deviceKey}/${bridgeHttp}/cover`, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: png,
    });
    expect(cover.status).toBe(200);
    bridge.send({ type: "device.add", id: "toy", protocol: "custom", name: "Toy", features: FEATURES });
    await bridge.expect("device.added");

    const { controller, welcome } = await helloController(String(channel.controllerKey));
    expect(welcome).toMatchObject({
      kind: "hub",
      devices: [{ name: "Alice · Toy", bridge: bridgeId }],
      bridges: [{ id: bridgeId, name: "Alice", devices: [{ name: "Alice · Toy" }] }],
    });
    const coverUrl = (welcome.bridges as { cover: string }[])[0]!.cover;
    expect(coverUrl).toStartWith(`/control/${channel.controllerKey}/cover/${bridgeId}`);
    expect((await fetch(`${HTTP}${coverUrl}`)).status).toBe(200);

    // A rename republishes both the bridge and the device list.
    bridge.send({ type: "profile", name: "Bob" });
    expect(await controller.expect("devices")).toMatchObject({ devices: [{ name: "Bob · Toy" }] });

    controller.send({ type: "photo.request", bridge: bridgeId, seconds: 1, timeout: 30 });
    expect(await controller.expect("photo.requested")).toMatchObject({ bridge: bridgeId, by: welcome.controller });
    expect(await bridge.expect("photo.request")).toMatchObject({ type: "photo.request" });

    controller.close();
    bridge.close();
  });

  test("hub channel: slave profile description and hub description reach both sides", async () => {
    const channel = await api("POST", "/channels", { name: "described", kind: "hub" });
    expect(channel.description).toBe("");
    await api("PATCH", `/channels/${channel.id}`, { description: "  House rules\r\nBe nice  " });

    const bridge = await Peer.open(`${WS}/device/${channel.deviceKey}`);
    bridge.send({ type: "hello", v: 1, agent: "test-bridge" });
    const bridgeWelcome = await bridge.expect("welcome");
    expect(bridgeWelcome).toMatchObject({ name: "described", description: "House rules\nBe nice" });
    const bridgeId = String(bridgeWelcome.bridge);
    bridge.send({ type: "profile", name: "Alice", description: " Likes tasks " });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
    await fetch(`${HTTP}/bridge/${channel.deviceKey}/${String(bridgeWelcome.bridgeHttp)}/cover`, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: png,
    });

    const { controller, welcome } = await helloController(String(channel.controllerKey));
    expect(welcome).toMatchObject({
      description: "House rules\nBe nice",
      bridges: [{ id: bridgeId, name: "Alice", description: "Likes tasks" }],
    });

    // A name-only profile (older bridges) keeps the description; "" clears it.
    bridge.send({ type: "profile", name: "Alicia" });
    expect(await controller.expect("bridge")).toMatchObject({ bridge: { name: "Alicia", description: "Likes tasks" } });
    bridge.send({ type: "profile", name: "Alicia", description: "" });
    expect(await controller.expect("bridge")).toMatchObject({ bridge: { description: "" } });
    bridge.send({ type: "profile", name: "Alicia", description: "x".repeat(201) });
    expect(await bridge.expect("error")).toMatchObject({ code: "bad_message", ref: "profile" });

    // Dashboard edits are pushed live to masters and slaves in the hub.name frame (known to older Slave apps).
    await api("PATCH", `/channels/${channel.id}`, { description: "New rules" });
    const pushed = { type: "hub.name", name: "described", description: "New rules" };
    expect(await controller.expect("hub.name")).toEqual(pushed);
    expect(await bridge.expect("hub.name")).toEqual(pushed);
    const state = await api("GET", "/state");
    const listed = (state.channels as Frame[]).find(entry => entry.id === channel.id)!;
    expect(listed).toMatchObject({ description: "New rules", bridges: [{ id: bridgeId, description: "" }] });

    const patch = (body: unknown) =>
      fetch(`${HTTP}/api/channels/${channel.id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await patch({})).status).toBe(400);
    expect((await patch({ description: "x".repeat(501) })).status).toBe(400);
    expect((await patch({ description: "bad\u0007" })).status).toBe(400);

    controller.close();
    bridge.close();
  });

  test("old /buttplug links still redirect, but no longer speak Buttplug", async () => {
    const key = "0".repeat(32);
    const response = await fetch(`${HTTP}/buttplug/${key}`, { redirect: "manual" });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Master");
    const channel = await api("POST", "/channels", { name: "legacy" });
    await expect(Peer.open(`${WS}/buttplug/${channel.controllerKey}`)).rejects.toThrow();
  });
});
