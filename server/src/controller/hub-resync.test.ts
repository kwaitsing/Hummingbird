import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// End-to-end: a master that reconnects (unstable network) gets back its identity, its ballots and open photo votes.

const TOKEN = "test-token";
const PORT = 33000 + Math.floor(Math.random() * 2000);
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
  dataDir = mkdtempSync(join(tmpdir(), "hummingbird-resync-"));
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


const SESSION_A = "a".repeat(32);

// A hub with one announced bridge, ready for photo requests and tasks.
const hubWithBridge = async (name: string) => {
  const channel = await api("POST", "/channels", { name, kind: "hub" });
  const joinKey = String(channel.deviceKey);
  const controllerKey = String(channel.controllerKey);
  const bridge = await Peer.open(`${WS}/device/${joinKey}`);
  bridge.send({ type: "hello", v: 1, agent: "test-bridge" });
  const welcome = await bridge.expect("welcome");
  bridge.send({ type: "profile", name: "Alice" });
  const cover = await fetch(`${HTTP}/bridge/${joinKey}/${welcome.bridgeHttp}/cover`, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: PNG,
  });
  expect(cover.status).toBe(200);
  return { joinKey, controllerKey, bridge, bridgeId: String(welcome.bridge), bridgeHttp: String(welcome.bridgeHttp) };
};

const master = async (controllerKey: string, session?: string) => {
  const peer = await Peer.open(`${WS}/control/${controllerKey}`);
  peer.send({ type: "hello", v: 1, agent: "test-master", ...(session === undefined ? {} : { session }) });
  const welcome = await peer.expect("welcome");
  return { peer, welcome };
};

describe("master resync", () => {
  test("welcome and pong carry the server time", async () => {
    const { controllerKey } = await hubWithBridge("clock");
    const { peer, welcome } = await master(controllerKey);
    expect(Math.abs(Number(welcome.now) - Date.now())).toBeLessThan(5000);
    peer.send({ type: "ping" });
    const pong = await peer.expect("pong");
    expect(Math.abs(Number(pong.now) - Date.now())).toBeLessThan(5000);
    peer.close();
  });

  test("an invalid session fails the handshake", async () => {
    const { controllerKey } = await hubWithBridge("bad-session");
    const peer = await Peer.open(`${WS}/control/${controllerKey}`);
    peer.send({ type: "hello", v: 1, agent: "test-master", session: "short" });
    expect(await peer.closed).toBe(4003);
  });

  test("a reconnect with the same session keeps the id and the ballots; re-voting replaces", async () => {
    const { controllerKey, bridgeId, bridge } = await hubWithBridge("identity");
    const first = await master(controllerKey, SESSION_A);
    const other = await master(controllerKey);
    expect(first.welcome.controller).toMatch(/^[0-9a-f]{32}$/);
    expect((await first.peer.expect("ballots")).tasks).toEqual({});

    // Two masters: the proposal stays open until the second votes.
    first.peer.send({ type: "task.propose", bridge: bridgeId, text: "Stretch" });
    const proposed = (await other.peer.expect("task", frame => (frame.task as Frame).status === "voting")).task as Frame;
    const taskId = String(proposed.id);
    expect((await first.peer.expect("ballots")).tasks).toEqual({ [taskId]: true });

    // The first master's socket is replaced by a new one with the same session (e.g. after a network change).
    const second = await master(controllerKey, SESSION_A);
    expect(await first.peer.closed).toBe(4000);
    expect(second.welcome.controller).toBe(first.welcome.controller);
    expect(await second.peer.expect("tasks")).toMatchObject({ tasks: [{ id: taskId, approve: 1, by: first.welcome.controller }] });
    expect(await second.peer.expect("ballots")).toMatchObject({ tasks: { [taskId]: true }, reviews: {}, photos: {}, locks: {}, punish: {} });

    // Voting again replaces the old ballot instead of adding one.
    second.peer.send({ type: "vote", request: taskId, approve: false, ballot: 9 });
    const tally = (await other.peer.expect("task", frame => (frame.task as Frame).id === taskId)).task as Frame;
    expect(tally).toMatchObject({ approve: 0, reject: 1, status: "voting" });
    // The snapshot names the ballot frame it answers; a refused ballot frame is named in the error.
    expect(await second.peer.expect("ballots")).toMatchObject({ tasks: { [taskId]: false }, ballot: 9 });
    second.peer.send({ type: "vote", request: "0000000000000000", approve: true, ballot: 10 });
    expect(await second.peer.expect("error")).toMatchObject({ ref: "vote", ballot: 10 });

    second.peer.close();
    other.peer.close();
    bridge.close();
  });

  test("a master connecting mid-request gets the open photo request, its vote and its own ballot", async () => {
    const { controllerKey, bridgeId, bridge, joinKey, bridgeHttp } = await hubWithBridge("photos");
    const first = await master(controllerKey, SESSION_A);
    const other = await master(controllerKey);
    first.peer.send({ type: "photo.request", bridge: bridgeId, seconds: 5 });
    const asked = await bridge.expect("photo.request");
    const requestId = String(asked.request);

    // Joining while the slave is still asked: the request is replayed.
    const late = await master(controllerKey);
    expect(await late.peer.expect("photo.requested")).toMatchObject({ request: requestId, bridge: bridgeId, seconds: 5 });

    const upload = await fetch(`${HTTP}/bridge/${joinKey}/${bridgeHttp}/photo/${requestId}`, {
      method: "PUT",
      headers: { "content-type": "image/jpeg" },
      body: JPEG,
    });
    expect(upload.status).toBe(200);
    await other.peer.expect("photo");
    first.peer.send({ type: "vote", request: requestId, approve: true });
    await other.peer.expect("vote", frame => frame.approve === 1);
    late.peer.close();

    // Reconnecting during the vote: request, photo, tally and own ballot come back.
    first.peer.close();
    await first.peer.closed;
    const again = await master(controllerKey, SESSION_A);
    expect(await again.peer.expect("photo.requested")).toMatchObject({ request: requestId });
    expect(await again.peer.expect("photo")).toMatchObject({ request: requestId, url: `/control/${controllerKey}/photo/${requestId}` });
    expect(await again.peer.expect("vote")).toMatchObject({ request: requestId, approve: 1, reject: 0 });
    expect((await again.peer.expect("ballots")).photos).toEqual({ [requestId]: true });

    again.peer.close();
    other.peer.close();
    bridge.close();
  });
});
