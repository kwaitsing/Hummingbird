import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// End-to-end: a slave that loses its connection keeps its place for the grace period and resumes it.

const TOKEN = "test-token";
const PORT = 33000 + Math.floor(Math.random() * 2000);
const GRACE_MS = 1500;
const HTTP = `http://127.0.0.1:${PORT}`;
const WS = `ws://127.0.0.1:${PORT}`;

type Frame = Record<string, unknown>;

class Peer {
  private queue: Frame[] = [];
  private waiters: ((frame: Frame) => void)[] = [];
  readonly closed: Promise<number>;
  private constructor(readonly ws: WebSocket) {
    this.closed = new Promise(resolve => ws.addEventListener("close", event => resolve(event.code)));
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
  // Skips frames until one matching the type (and predicate) arrives.
  expect = async (type: string, match: (frame: Frame) => boolean = () => true, timeoutMs = 2000) => {
    for (;;) {
      const frame = await this.next(timeoutMs);
      if (frame.type === type && match(frame)) return frame;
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

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);

let server: ReturnType<typeof Bun.spawn>;
let dataDir: string;

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "hummingbird-resume-"));
  server = Bun.spawn(["bun", "run", "src/index.ts"], {
    cwd: join(import.meta.dir, "../.."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", ADMIN_TOKEN: TOKEN, DB_PATH: join(dataDir, "db.sqlite"), SLAVE_RESUME_GRACE_MS: String(GRACE_MS) },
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



const TOKEN_A = "a".repeat(32);

// A slave with a complete profile. `extra` goes into its hello (slave token, resume id).
const joinSlave = async (joinKey: string, extra: Frame = {}) => {
  const peer = await Peer.open(`${WS}/device/${joinKey}`);
  peer.send({ type: "hello", v: 1, agent: "test-slave", ...extra });
  const welcome = await peer.expect("welcome");
  return { peer, welcome, bridgeId: String(welcome.bridge), bridgeHttp: String(welcome.bridgeHttp) };
};

const announce = async (joinKey: string, slave: Awaited<ReturnType<typeof joinSlave>>) => {
  slave.peer.send({ type: "profile", name: "Alice" });
  const cover = await fetch(`${HTTP}/bridge/${joinKey}/${slave.bridgeHttp}/cover`, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: PNG,
  });
  expect(cover.status).toBe(200);
  slave.peer.send({ type: "device.add", id: "toy", protocol: "lovense", identifier: "Z", name: "Edge" });
  await slave.peer.expect("device.added");
};

const master = async (controllerKey: string) => {
  const peer = await Peer.open(`${WS}/control/${controllerKey}`);
  peer.send({ type: "hello", v: 1, agent: "test-master" });
  await peer.expect("welcome");
  return peer;
};

const bridgeFrame = (id: string, match: (bridge: Frame) => boolean) => (frame: Frame) =>
  (frame.bridge as Frame | undefined)?.id === id && match(frame.bridge as Frame);

describe("slave resume", () => {
  test("a slave that comes back with its token keeps its id, tasks, photo request and paused punishment", async () => {
    const channel = await api("POST", "/channels", { name: "resume", kind: "hub" });
    const joinKey = String(channel.deviceKey);
    const slave = await joinSlave(joinKey, { slave: TOKEN_A });
    await announce(joinKey, slave);
    const boss = await master(String(channel.controllerKey));

    // A punishment (the slave refuses a photo), an open task with a time limit, then an open photo request.
    boss.send({ type: "photo.request", bridge: slave.bridgeId, seconds: 30 });
    const first = await slave.peer.expect("photo.request");
    slave.peer.send({ type: "photo.reject", request: first.request });
    const punish = await boss.expect("punish");
    boss.send({ type: "task.propose", bridge: slave.bridgeId, text: "Stretch", duration: 600 });
    const task = (await boss.expect("task", frame => (frame.task as Frame).status === "assigned")).task as Frame;
    boss.send({ type: "photo.request", bridge: slave.bridgeId, seconds: 5, timeout: 60 });
    const asked = await slave.peer.expect("photo.request");

    // The socket drops: the slave stays listed as away, without toys and with the punishment paused.
    slave.peer.close();
    const away = await boss.expect("bridge", bridgeFrame(slave.bridgeId, bridge => bridge.away !== null));
    expect(away.bridge).toMatchObject({ devices: [], punishing: null });
    expect(Number((away.bridge as Frame).punishPaused)).toBeGreaterThan(20);
    // A new photo request has to wait for the slave.
    boss.send({ type: "photo.request", bridge: slave.bridgeId, seconds: 5 });
    expect(await boss.expect("error")).toMatchObject({ ref: "photo.request", message: "Slave is offline" });
    await Bun.sleep(400);

    // Back within the grace period, with the same token (as older Slave apps do, without `resume`).
    const back = await joinSlave(joinKey, { slave: TOKEN_A });
    expect(back.bridgeId).toBe(slave.bridgeId);
    expect(back.bridgeHttp).toBe(slave.bridgeHttp);
    const resent: Frame[] = [];
    for (const type of ["punish", "photo.request", "task"]) resent.push(await back.peer.expect(type));
    const [resumedPunish, resumedRequest, resumedTask] = resent as [Frame, Frame, Frame];
    // The paused time continues: about as much was left as before the drop, not 400 ms less.
    expect(Number(resumedPunish.until) - Date.now()).toBeGreaterThan(Number(punish.until) - Date.now());
    expect(resumedRequest.request).toBe(asked.request);
    expect(Number(resumedRequest.deadline)).toBeGreaterThan(Number(asked.deadline) + 300);
    expect(resumedTask).toMatchObject({ task: { id: task.id, status: "assigned" } });
    expect(Number((resumedTask.task as Frame).due)).toBeGreaterThan(Number(task.due) + 300);

    // Masters see it back, with the moved due time and the photo request's new deadline.
    await boss.expect("bridge", bridgeFrame(slave.bridgeId, bridge => bridge.away === null));
    expect(await boss.expect("photo.requested")).toMatchObject({ request: asked.request, deadline: resumedRequest.deadline });
    back.peer.close();
    boss.close();
  });

  test("the private HTTP id resumes too, and takes over a link still open on the server", async () => {
    const channel = await api("POST", "/channels", { name: "takeover", kind: "hub" });
    const joinKey = String(channel.deviceKey);
    const slave = await joinSlave(joinKey);
    await announce(joinKey, slave);
    const again = await joinSlave(joinKey, { resume: slave.bridgeHttp });
    expect(again.bridgeId).toBe(slave.bridgeId);
    expect(await slave.peer.closed).toBe(4000);
    // The old socket's close did not make the link away again: masters see one slave, present.
    const boss = await Peer.open(`${WS}/control/${channel.controllerKey}`);
    boss.send({ type: "hello", v: 1, agent: "test-master" });
    const welcome = await boss.expect("welcome");
    expect(welcome.bridges).toMatchObject([{ id: slave.bridgeId, away: null }]);
    again.peer.close();
    boss.close();
  });

  test("after the grace period the slave and its tasks are gone; a late return is a new slave", async () => {
    const channel = await api("POST", "/channels", { name: "expire", kind: "hub" });
    const joinKey = String(channel.deviceKey);
    const slave = await joinSlave(joinKey, { slave: TOKEN_A });
    await announce(joinKey, slave);
    const boss = await master(String(channel.controllerKey));
    boss.send({ type: "task.propose", bridge: slave.bridgeId, text: "Stretch" });
    const task = (await boss.expect("task", frame => (frame.task as Frame).status === "assigned")).task as Frame;
    slave.peer.close();
    await boss.expect("bridge", bridgeFrame(slave.bridgeId, bridge => bridge.away !== null));
    expect(await boss.expect("task.removed", () => true, GRACE_MS + 2000)).toEqual({ type: "task.removed", id: task.id });
    expect(await boss.expect("bridge.removed")).toEqual({ type: "bridge.removed", id: slave.bridgeId });
    const late = await joinSlave(joinKey, { slave: TOKEN_A, resume: slave.bridgeHttp });
    expect(late.bridgeId).not.toBe(slave.bridgeId);
    late.peer.close();
    boss.close();
  });

  test("on a direct channel a different slave still replaces the one that is away", async () => {
    const channel = await api("POST", "/channels", { name: "direct" });
    const joinKey = String(channel.deviceKey);
    const slave = await joinSlave(joinKey, { slave: TOKEN_A });
    await announce(joinKey, slave);
    const boss = await master(String(channel.controllerKey));
    slave.peer.close();
    await boss.expect("bridge", bridgeFrame(slave.bridgeId, bridge => bridge.away !== null));
    const other = await joinSlave(joinKey, { slave: "b".repeat(32) });
    expect(other.bridgeId).not.toBe(slave.bridgeId);
    expect(await boss.expect("bridge.removed")).toEqual({ type: "bridge.removed", id: slave.bridgeId });
    other.peer.close();
    boss.close();
  });
});
