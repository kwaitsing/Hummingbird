import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// End-to-end: masters vote on which slave is punished; the controller-key info route names the channel.

const TOKEN = "test-token";
const PORT = 35000 + Math.floor(Math.random() * 2000);
const HTTP = `http://127.0.0.1:${PORT}`;
const WS = `ws://127.0.0.1:${PORT}`;

type Frame = Record<string, unknown>;

class Peer {
  private queue: Frame[] = [];
  private waiters: ((frame: Frame) => void)[] = [];
  private constructor(readonly ws: WebSocket) {
    ws.onmessage = event => {
      const frame = JSON.parse(String(event.data)) as Frame;
      const waiter = this.waiters.shift();
      if (waiter) waiter(frame);
      else this.queue.push(frame);
    };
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
  expect = async (type: string, match: (frame: Frame) => boolean = () => true) => {
    for (;;) {
      const frame = await this.next();
      if (frame.type === type && match(frame)) return frame;
    }
  };
  // Frames received so far that match, without waiting.
  drain = (type: string) => {
    const found = this.queue.filter(frame => frame.type === type);
    this.queue = this.queue.filter(frame => frame.type !== type);
    return found;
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

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

let server: ReturnType<typeof Bun.spawn>;
let dataDir: string;

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "hummingbird-punish-vote-"));
  server = Bun.spawn(["bun", "run", "src/index.ts"], {
    cwd: join(import.meta.dir, "../.."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", ADMIN_TOKEN: TOKEN, DB_PATH: join(dataDir, "db.sqlite"),
      // A slave leaving is removed at once here; slave resume (the grace period) is tested in slave-resume.test.ts.
      SLAVE_RESUME_GRACE_MS: "0" },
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

const joinBridge = async (joinKey: string, name: string) => {
  const bridge = await Peer.open(`${WS}/device/${joinKey}`);
  bridge.send({ type: "hello", v: 1, agent: "test-bridge" });
  const welcome = await bridge.expect("welcome");
  const id = String(welcome.bridge);
  bridge.send({ type: "profile", name });
  const cover = await fetch(`${HTTP}/bridge/${joinKey}/${welcome.bridgeHttp}/cover`, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: PNG,
  });
  expect(cover.status).toBe(200);
  return { bridge, id };
};

const joinController = async (controllerKey: string) => {
  const controller = await Peer.open(`${WS}/control/${controllerKey}`);
  controller.send({ type: "hello", v: 1, agent: "test-controller" });
  const welcome = await controller.expect("welcome");
  return { controller, id: String(welcome.controller), welcome };
};

describe("punishment vote", () => {
  test("masters pick a slave; the most votes is punished; the vote closes once everyone voted", async () => {
    const channel = await api("POST", "/channels", { name: "punish vote", kind: "hub" });
    const joinKey = String(channel.deviceKey);
    const controllerKey = String(channel.controllerKey);
    const alice = await joinBridge(joinKey, "Alice");
    const bob = await joinBridge(joinKey, "Bob");
    const m1 = await joinController(controllerKey);
    const m2 = await joinController(controllerKey);

    // Validation.
    m1.controller.send({ type: "punish.vote.start", seconds: 0 });
    expect(await m1.controller.expect("error")).toMatchObject({ ref: "punish.vote.start", code: "bad_message" });
    m1.controller.send({ type: "punish.vote.start", seconds: 3601 });
    expect(await m1.controller.expect("error")).toMatchObject({ ref: "punish.vote.start" });
    m1.controller.send({ type: "punish.vote.start", seconds: 5, candidates: ["nope"] });
    expect(await m1.controller.expect("error")).toMatchObject({ ref: "punish.vote.start", message: "Slave not found" });

    m1.controller.send({ type: "punish.vote.start", seconds: 5 });
    const started = (await m2.controller.expect("punish.vote")).vote as Frame;
    expect(started).toMatchObject({ by: m1.id, seconds: 5, voted: [] });
    expect(new Set(started.candidates as string[])).toEqual(new Set([alice.id, bob.id]));
    const voteId = String(started.id);

    // One vote at a time.
    m2.controller.send({ type: "punish.vote.start", seconds: 5 });
    expect(await m2.controller.expect("error")).toMatchObject({ message: "A punishment vote is already running" });

    m1.controller.send({ type: "punish.vote", vote: voteId, bridge: "nope" });
    expect(await m1.controller.expect("error")).toMatchObject({ message: "Not a candidate" });

    m1.controller.send({ type: "punish.vote", vote: voteId, bridge: bob.id });
    expect((await m2.controller.expect("punish.vote")).vote).toMatchObject({ voted: [m1.id] });
    m2.controller.send({ type: "punish.vote", vote: voteId, bridge: bob.id });

    const verdict = await m1.controller.expect("punish.verdict");
    expect(verdict).toMatchObject({ vote: voteId, bridge: bob.id, seconds: 5, tie: false, counts: { [bob.id]: 2, [alice.id]: 0 } });
    expect(await m1.controller.expect("punish", frame => frame.bridge === bob.id)).toBeTruthy();
    // The slave only gets the normal punish frame.
    const punish = await bob.bridge.expect("punish");
    expect(punish.until).toBeGreaterThan(Date.now());
    expect(bob.bridge.drain("punish.vote")).toEqual([]);
    expect(alice.bridge.drain("punish")).toEqual([]);

    alice.bridge.close();
    bob.bridge.close();
    m1.controller.close();
    m2.controller.close();
  });

  test("late joiners see the vote; a disconnected candidate is dropped; no candidates ends it without a punishment", async () => {
    const channel = await api("POST", "/channels", { name: "drop", kind: "hub" });
    const joinKey = String(channel.deviceKey);
    const controllerKey = String(channel.controllerKey);
    const alice = await joinBridge(joinKey, "Alice");
    const bob = await joinBridge(joinKey, "Bob");
    const m1 = await joinController(controllerKey);

    m1.controller.send({ type: "punish.vote.start", seconds: 5, candidates: [alice.id, alice.id] });
    const started = (await m1.controller.expect("punish.vote")).vote as Frame;
    expect(started.candidates).toEqual([alice.id]);

    const m2 = await joinController(controllerKey);
    expect((await m2.controller.expect("punish.vote")).vote).toMatchObject({ id: started.id });

    // Bob is not a candidate: leaving changes nothing. Alice leaving empties the ballot.
    bob.bridge.close();
    alice.bridge.close();
    const verdict = await m2.controller.expect("punish.verdict");
    expect(verdict).toMatchObject({ vote: started.id, bridge: null, tie: false });

    m1.controller.close();
    m2.controller.close();
  });

  test("single channels are hubs limited to one slave: with none, there is nobody to vote on", async () => {
    const channel = await api("POST", "/channels", { name: "direct one" });
    const m1 = await joinController(String(channel.controllerKey));
    // A single channel is named by its slave, not the dashboard: none is connected yet.
    expect(m1.welcome).toMatchObject({ kind: "direct", name: "", bridges: [] });
    m1.controller.send({ type: "punish.vote.start", seconds: 5 });
    expect(await m1.controller.expect("error")).toMatchObject({ message: "No slaves to vote on" });
    m1.controller.close();
  });
});

describe("single channel punishment vote (yes/no)", () => {
  test("punished only when more than half of the masters vote yes; settled votes close early", async () => {
    const channel = await api("POST", "/channels", { name: "solo vote" });
    const deviceKey = String(channel.deviceKey);
    const controllerKey = String(channel.controllerKey);
    const alice = await joinBridge(deviceKey, "Alice");
    const m1 = await joinController(controllerKey);
    const m2 = await joinController(controllerKey);
    const m3 = await joinController(controllerKey);

    // Candidates are ignored: the one slave is on the ballot.
    m1.controller.send({ type: "punish.vote.start", seconds: 7, candidates: ["nope"] });
    const started = (await m2.controller.expect("punish.vote")).vote as Frame;
    expect(started).toMatchObject({ single: true, candidates: [alice.id], against: 0 });

    // A plain pick is refused; ballots are yes/no.
    m1.controller.send({ type: "punish.vote", vote: started.id, bridge: alice.id });
    expect(await m1.controller.expect("error")).toMatchObject({ message: "approve must be a boolean" });

    // 1 yes, 1 no of 3 masters: not settled yet.
    m1.controller.send({ type: "punish.vote", vote: started.id, approve: true });
    m2.controller.send({ type: "punish.vote", vote: started.id, approve: false });
    let latest = (await m3.controller.expect("punish.vote")).vote as Frame;
    while ((latest.voted as string[]).length < 2) latest = (await m3.controller.expect("punish.vote")).vote as Frame;
    expect(latest).toMatchObject({ counts: { [alice.id]: 1 }, against: 1 });

    // 2 yes of 3: more than half, punished at once.
    m3.controller.send({ type: "punish.vote", vote: started.id, approve: true });
    expect(await m1.controller.expect("punish.verdict")).toMatchObject({ bridge: alice.id, seconds: 7, single: true, against: 1 });
    expect(await alice.bridge.expect("punish")).toMatchObject({ type: "punish" });

    for (const peer of [m1.controller, m2.controller, m3.controller, alice.bridge]) peer.close();
  });

  test("masters cannot set or stop a punished slave's toys", async () => {
    const channel = await api("POST", "/channels", { name: "solo locked" });
    const alice = await joinBridge(String(channel.deviceKey), "Alice");
    alice.bridge.send({ type: "device.add", id: "toy", protocol: "custom", name: "Toy", features: [{ index: 0, description: "", output: { vibrate: { value: [0, 20] } } }] });
    await alice.bridge.expect("device.added");
    const m1 = await joinController(String(channel.controllerKey));
    m1.controller.send({ type: "output", index: 0, feature: 0, output: "vibrate", value: 5 });
    expect(await m1.controller.expect("level")).toMatchObject({ index: 0, value: 5 });

    m1.controller.send({ type: "punish.vote.start", seconds: 5 });
    const started = (await m1.controller.expect("punish.vote")).vote as Frame;
    m1.controller.send({ type: "punish.vote", vote: started.id, approve: true });
    await m1.controller.expect("punish", frame => frame.bridge === alice.id);

    m1.controller.send({ type: "output", index: 0, feature: 0, output: "vibrate", value: 7 });
    expect(await m1.controller.expect("error")).toMatchObject({ ref: "output", code: "punished" });
    m1.controller.send({ type: "stop", index: 0 });
    expect(await m1.controller.expect("error")).toMatchObject({ ref: "stop", code: "punished" });
    for (const peer of [m1.controller, alice.bridge]) peer.close();
  });

  test("a majority of no closes the vote early and spares the slave", async () => {
    const channel = await api("POST", "/channels", { name: "solo spare" });
    const alice = await joinBridge(String(channel.deviceKey), "Alice");
    const m1 = await joinController(String(channel.controllerKey));
    const m2 = await joinController(String(channel.controllerKey));
    m1.controller.send({ type: "punish.vote.start", seconds: 5 });
    const started = (await m1.controller.expect("punish.vote")).vote as Frame;
    // 1 no of 2 masters: yes can no longer be more than half.
    m2.controller.send({ type: "punish.vote", vote: started.id, approve: false });
    expect(await m1.controller.expect("punish.verdict")).toMatchObject({ bridge: null, single: true, against: 1 });
    for (const peer of [m1.controller, m2.controller, alice.bridge]) peer.close();
  });
});

describe("controller info route", () => {
  test("returns the channel name (a single channel: its slave's) and kind for a valid controller key", async () => {
    const hub = await api("POST", "/channels", { name: "Friday group", kind: "hub" });
    const direct = await api("POST", "/channels", { name: "Edge", kind: "direct" });
    const hubInfo = await fetch(`${HTTP}/control/${String(hub.controllerKey)}/info`);
    expect(hubInfo.status).toBe(200);
    expect(hubInfo.headers.get("access-control-allow-origin")).toBe("*");
    expect(await hubInfo.json()).toEqual({ name: "Friday group", kind: "hub" });
    expect(await (await fetch(`${HTTP}/control/${String(direct.controllerKey)}/info`)).json()).toEqual({ name: "", kind: "direct" });
    expect((await fetch(`${HTTP}/control/${"0".repeat(32)}/info`)).status).toBe(401);
  });
});
