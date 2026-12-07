import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// End-to-end: the slave sets the lock time; masters vote, set the countdown visibility and early-open permission, and
// watch the lock live.

const TOKEN = "test-token";
const PORT = 35000 + Math.floor(Math.random() * 2000);
const HTTP = `http://127.0.0.1:${PORT}`;
const WS = `ws://127.0.0.1:${PORT}`;
const SLAVE = "0123456789abcdef0123456789abcdef";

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
  dataDir = mkdtempSync(join(tmpdir(), "hummingbird-lock-"));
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

const lockOf = (frame: Frame) => (frame.bridge as Frame).lock as Frame | null;

describe("chastity lock permissions", () => {
  test("masters vote for full unlock; a tie keeps it locked and approval exposes the code only to the slave", async () => {
    const channel = await api("POST", "/channels", { name: "unlock vote", kind: "hub" });
    const bridge = await Peer.open(`${WS}/device/${channel.deviceKey}`);
    const first = await Peer.open(`${WS}/control/${channel.controllerKey}`);
    const second = await Peer.open(`${WS}/control/${channel.controllerKey}`);
    try {
      bridge.send({ type: "hello", v: 1, agent: "test-bridge", slave: SLAVE });
      const welcome = await bridge.expect("welcome");
      const bridgeId = String(welcome.bridge);
      const bridgeHttp = String(welcome.bridgeHttp);
      bridge.send({ type: "profile", name: "Alice" });
      await fetch(`${HTTP}/bridge/${channel.deviceKey}/${bridgeHttp}/cover`, {
        method: "PUT", headers: { "content-type": "image/png" }, body: PNG,
      });
      for (const master of [first, second]) {
        master.send({ type: "hello", v: 1, agent: "test-controller" });
        await master.expect("welcome");
      }
      first.send({ type: "lock.unlock", bridge: bridgeId });
      await first.expect("error");
      bridge.send({ type: "lock.add" });
      await first.expect("bridge", frame => lockOf(frame)?.state === "setup");
      bridge.send({ type: "lock.settings", duration: 3600 });
      await first.expect("bridge", frame => lockOf(frame)?.duration === 3600);
      const photoUrl = `${HTTP}/bridge/${channel.deviceKey}/${bridgeHttp}/lock`;
      expect((await fetch(photoUrl, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: JPEG })).status).toBe(200);
      await first.expect("bridge", frame => lockOf(frame)?.state === "locked");
      bridge.send({ type: "lock.open", reason: "temporary" });
      const requested = await first.expect("bridge", frame => (lockOf(frame)?.vote as Frame)?.kind === "open");
      expect((requested.bridge as Frame).openRequests).toBe(1);
      const openingVote = (lockOf(requested)?.vote as Frame).id;
      first.send({ type: "lock.vote", vote: openingVote, approve: false });
      second.send({ type: "lock.vote", vote: openingVote, approve: false });
      await first.expect("lock.verdict");
      await first.expect("bridge", frame => lockOf(frame)?.vote === null);
      // Master unlock votes are independent of permission for slave opening requests.
      first.send({ type: "lock.config", bridge: bridgeId, earlyOpen: false });
      await first.expect("bridge", frame => lockOf(frame)?.earlyOpen === false);
      for (const approved of [false, true]) {
        first.send({ type: "lock.unlock", bridge: bridgeId });
        const frame = await first.expect("bridge", frame => (lockOf(frame)?.vote as Frame)?.kind === "unlock");
        const vote = (lockOf(frame)?.vote as Frame).id;
        expect((lockOf(frame)?.vote as Frame).by).toBe("master");
        first.send({ type: "lock.unlock", bridge: bridgeId });
        await first.expect("error");
        first.send({ type: "lock.vote", vote, approve: true });
        second.send({ type: "lock.vote", vote, approve: approved });
        expect(await first.expect("lock.verdict")).toMatchObject({ kind: "unlock", result: approved ? "approved" : "rejected" });
        const result = await first.expect("bridge", frame => lockOf(frame)?.vote === null);
        expect(lockOf(result)?.state).toBe(approved ? "unlocked" : "locked");
        expect((result.bridge as Frame).openRequests).toBe(approved ? 0 : 1);
        if (approved) {
          expect(lockOf(result)).toMatchObject({ until: null, duration: null, reason: null, visible: false, earlyOpen: true, vote: null });
        }
        expect(lockOf(result)).not.toHaveProperty("photo");
        expect((await fetch(photoUrl)).status).toBe(approved ? 200 : 403);
      }
      expect(await bridge.expect("lock.unlocked")).toMatchObject({ reason: "vote" });
      expect((await fetch(`${HTTP}/control/${channel.controllerKey}/lock/${bridgeId}`)).status).toBe(404);
      first.send({ type: "lock.unlock", bridge: bridgeId });
      await first.expect("error");
      // Starting another session and letting its timer expire also clears a pending request and its counter.
      bridge.send({ type: "lock.remove" });
      await first.expect("bridge", frame => lockOf(frame) === null);
      bridge.send({ type: "lock.add" });
      await first.expect("bridge", frame => lockOf(frame)?.state === "setup");
      bridge.send({ type: "lock.settings", duration: 1 });
      await first.expect("bridge", frame => lockOf(frame)?.duration === 1);
      expect((await fetch(photoUrl, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: JPEG })).status).toBe(200);
      await first.expect("bridge", frame => lockOf(frame)?.state === "locked");
      bridge.send({ type: "lock.open", reason: "cleaning" });
      const pending = await first.expect("bridge", frame => (lockOf(frame)?.vote as Frame)?.kind === "open");
      expect((pending.bridge as Frame).openRequests).toBe(1);
      const expired = await first.expect("bridge", frame => lockOf(frame)?.state === "unlocked");
      expect((expired.bridge as Frame).openRequests).toBe(0);
      expect(lockOf(expired)).toMatchObject({ until: null, duration: null, reason: null, visible: false, earlyOpen: true, vote: null });
      expect((await fetch(photoUrl)).status).toBe(200);
    } finally {
      bridge.close();
      first.close();
      second.close();
      await api("DELETE", `/channels/${channel.id}`);
    }
  });

  test("the slave sets the lock time; the timer starts at the photo; it can only grow; masters set countdown and early open", async () => {
    const channel = await api("POST", "/channels", { name: "locks", kind: "hub" });
    const joinKey = String(channel.deviceKey);
    const controllerKey = String(channel.controllerKey);

    const bridge = await Peer.open(`${WS}/device/${joinKey}`);
    bridge.send({ type: "hello", v: 1, agent: "test-bridge", slave: SLAVE });
    const welcome = await bridge.expect("welcome");
    const bridgeId = String(welcome.bridge);
    const bridgeHttp = String(welcome.bridgeHttp);
    expect(await bridge.expect("lock")).toMatchObject({ lock: null, openRequests: 0 });
    bridge.send({ type: "profile", name: "Alice" });
    const cover = await fetch(`${HTTP}/bridge/${joinKey}/${bridgeHttp}/cover`, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: PNG,
    });
    expect(cover.status).toBe(200);

    const controller = await Peer.open(`${WS}/control/${controllerKey}`);
    controller.send({ type: "hello", v: 1, agent: "test-controller" });
    await controller.expect("welcome");

    bridge.send({ type: "lock.add" });
    expect(await bridge.expect("lock")).toMatchObject({ lock: { state: "setup", duration: null, until: null, visible: false, earlyOpen: true } });
    await controller.expect("bridge", frame => lockOf(frame)?.state === "setup");

    // No duration yet: the photo cannot lock it.
    const lockUrl = `${HTTP}/bridge/${joinKey}/${bridgeHttp}/lock`;
    const put = () => fetch(lockUrl, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: JPEG });
    expect((await put()).status).toBe(409);

    // Extending is for running locks only; bad values are refused.
    bridge.send({ type: "lock.settings", extend: 60 });
    expect(await bridge.expect("error")).toMatchObject({ ref: "lock.settings", code: "bad_message" });
    bridge.send({ type: "lock.settings", duration: 0 });
    expect(await bridge.expect("error")).toMatchObject({ ref: "lock.settings", code: "bad_message" });

    // The countdown and early opening are the masters' settings: the slave may not send them.
    bridge.send({ type: "lock.settings", duration: 7200, visible: true });
    expect(await bridge.expect("error")).toMatchObject({ ref: "lock.settings", code: "bad_message" });
    bridge.send({ type: "lock.settings", earlyOpen: false });
    expect(await bridge.expect("error")).toMatchObject({ ref: "lock.settings", code: "bad_message" });

    // Any single master sets them, no vote; both sides see the change live.
    controller.send({ type: "lock.config", bridge: bridgeId, visible: "yes" });
    expect(await controller.expect("error")).toMatchObject({ code: "bad_message" });
    controller.send({ type: "lock.config", bridge: bridgeId, visible: true });
    expect(await bridge.expect("lock", frame => (frame.lock as Frame).visible === true)).toMatchObject({ lock: { state: "setup", until: null } });
    await controller.expect("bridge", frame => lockOf(frame)?.visible === true);

    // The duration in setup can change freely and reaches the masters live.
    bridge.send({ type: "lock.settings", duration: 7200 });
    expect(await bridge.expect("lock")).toMatchObject({ lock: { state: "setup", duration: 7200, until: null, visible: true } });
    await controller.expect("bridge", frame => lockOf(frame)?.duration === 7200);
    bridge.send({ type: "lock.settings", duration: 3600 });
    await controller.expect("bridge", frame => lockOf(frame)?.duration === 3600);

    // Masters cannot set, release or start an opening any more.
    for (const type of ["lock.set", "lock.release", "lock.clean"]) {
      controller.send({ type, bridge: bridgeId, seconds: 60 });
      expect(await controller.expect("error")).toMatchObject({ code: "bad_message" });
    }

    // The timer starts when the photo locks the lock, not when the duration was chosen.
    await Bun.sleep(300);
    const before = Date.now();
    expect((await put()).status).toBe(200);
    const locked = await controller.expect("bridge", frame => lockOf(frame)?.state === "locked");
    expect(lockOf(locked)).not.toHaveProperty("photo");
    expect((await fetch(`${HTTP}/control/${controllerKey}/lock/${bridgeId}`)).status).toBe(404);
    expect((await fetch(lockUrl)).status).toBe(403);
    const until = lockOf(locked)?.until as number;
    expect(until).toBeGreaterThanOrEqual(before + 3600_000);
    expect(until).toBeLessThanOrEqual(Date.now() + 3600_000);
    expect(await bridge.expect("lock", frame => (frame.lock as Frame).state === "locked")).toMatchObject({ lock: { until } });

    // Once locked the duration is fixed: it can only be extended.
    bridge.send({ type: "lock.settings", duration: 60 });
    expect(await bridge.expect("error")).toMatchObject({ ref: "lock.settings" });
    bridge.send({ type: "lock.settings", extend: -60 });
    expect(await bridge.expect("error")).toMatchObject({ ref: "lock.settings" });
    bridge.send({ type: "lock.settings", extend: 600 });
    const extended = await controller.expect("bridge", frame => lockOf(frame)?.until === until + 600_000);
    expect(lockOf(extended)?.duration).toBe(4200);

    // A master hiding the countdown hides the end time from the slave only.
    controller.send({ type: "lock.config", bridge: bridgeId, visible: false });
    expect(await bridge.expect("lock", frame => (frame.lock as Frame).visible === false)).toMatchObject({ lock: { until: null } });
    const hidden = await controller.expect("bridge", frame => lockOf(frame)?.visible === false);
    expect(lockOf(hidden)?.until).toBe(until + 600_000);

    // With early opening forbidden, the slave cannot ask (and gets no mark).
    controller.send({ type: "lock.config", bridge: bridgeId, earlyOpen: false });
    expect(await bridge.expect("lock", frame => (frame.lock as Frame).earlyOpen === false)).toMatchObject({ openRequests: 0 });
    await controller.expect("bridge", frame => lockOf(frame)?.earlyOpen === false);
    bridge.send({ type: "lock.open", reason: "temporary" });
    expect(await bridge.expect("error")).toMatchObject({ ref: "lock.open", code: "bad_message" });
    controller.send({ type: "lock.config", bridge: bridgeId, earlyOpen: true });
    await controller.expect("bridge", frame => lockOf(frame)?.earlyOpen === true);

    // Only the slave asks to open; masters vote.
    bridge.send({ type: "lock.open", reason: "cleaning" });
    const voting = await controller.expect("bridge", frame => (lockOf(frame)?.vote as Frame | null)?.kind === "open");
    const vote = lockOf(voting)?.vote as Frame;
    expect(vote.by).toBe("slave");
    expect((voting.bridge as Frame).openRequests).toBe(1);
    controller.send({ type: "lock.vote", vote: vote.id, approve: true });
    await controller.expect("bridge", frame => (lockOf(frame)?.vote as Frame | null)?.approve === 1);
    // The only connected master approved: the vote resolves at once instead of after 30 s.
    expect(await controller.expect("lock.verdict")).toMatchObject({ vote: vote.id, kind: "open", result: "approved", approve: 1 });
    expect(await bridge.expect("lock.verdict")).toMatchObject({ kind: "open", result: "approved" });
    await controller.expect("bridge", frame => lockOf(frame)?.state === "open" && lockOf(frame)?.vote === null);

    bridge.close();
    controller.close();
  });
});
