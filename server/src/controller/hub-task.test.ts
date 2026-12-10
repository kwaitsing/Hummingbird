import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// End-to-end: hub tasks are finished only by uploading a proof photo, which every controller can fetch.

const TOKEN = "test-token";
const PORT = 33000 + Math.floor(Math.random() * 2000);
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
  dataDir = mkdtempSync(join(tmpdir(), "hummingbird-task-"));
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

describe("hub task proof photos", () => {
  test("done needs a photo; controllers and the slave can fetch it; it goes with the task", async () => {
    const channel = await api("POST", "/channels", { name: "tasks", kind: "hub" });
    const joinKey = String(channel.deviceKey);
    const controllerKey = String(channel.controllerKey);
    const bridge = await Peer.open(`${WS}/device/${joinKey}`);
    bridge.send({ type: "hello", v: 1, agent: "test-bridge" });
    const welcome = await bridge.expect("welcome");
    const bridgeId = String(welcome.bridge);
    const bridgeHttp = String(welcome.bridgeHttp);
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
    expect(await controller.expect("tasks")).toEqual({ type: "tasks", tasks: [] });

    // The only controller is the proposer, so the vote closes at once.
    controller.send({ type: "task.propose", bridge: bridgeId, text: "Water the plants" });
    const assigned = await controller.expect("task", frame => (frame.task as Frame).status === "assigned");
    const task = assigned.task as Frame;
    expect(task.photo).toBeNull();
    const taskId = String(task.id);
    expect(await bridge.expect("task")).toMatchObject({ task: { id: taskId, status: "assigned", photo: false } });

    // A bare task.done is refused.
    bridge.send({ type: "task.done", task: taskId });
    expect(await bridge.expect("error")).toMatchObject({ ref: "task.done", code: "bad_message" });

    const taskUrl = `${HTTP}/bridge/${joinKey}/${bridgeHttp}/task/${taskId}`;
    // Validation is the same as other hub images.
    expect((await fetch(taskUrl, { method: "PUT", headers: { "content-type": "text/plain" }, body: "x" })).status).toBe(415);
    expect((await fetch(`${HTTP}/bridge/${joinKey}/${bridgeHttp}/task/0000000000000000`, {
      method: "PUT",
      headers: { "content-type": "image/jpeg" },
      body: JPEG,
    })).status).toBe(404);
    expect((await fetch(`${HTTP}/bridge/${"f".repeat(32)}/${bridgeHttp}/task/${taskId}`, {
      method: "PUT",
      headers: { "content-type": "image/jpeg" },
      body: JPEG,
    })).status).toBe(401);

    const upload = await fetch(taskUrl, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: JPEG });
    expect(upload.status).toBe(200);
    const review = (await controller.expect("task", frame => (frame.task as Frame).status === "review")).task as Frame;
    expect(review.photo).toBe(`/control/${controllerKey}/task/${taskId}`);
    expect(review.review).toMatchObject({ approve: 0, reject: 0 });
    expect(await bridge.expect("task")).toMatchObject({ task: { id: taskId, status: "review", photo: true } });

    // One proof per task.
    expect((await fetch(taskUrl, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: JPEG })).status).toBe(409);

    // Every connected master approved, so the review closes early.
    controller.send({ type: "vote", request: taskId, approve: true });
    const done = (await controller.expect("task", frame => (frame.task as Frame).status === "done")).task as Frame;
    expect(done.review).toMatchObject({ approve: 1, reject: 0 });
    expect(await bridge.expect("task")).toMatchObject({ task: { id: taskId, status: "done", photo: true } });

    const master = await fetch(`${HTTP}${done.photo}`);
    expect(master.status).toBe(200);
    expect(master.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await master.arrayBuffer())).toEqual(JPEG);
    expect((await fetch(`${HTTP}/control/${"f".repeat(32)}/task/${taskId}`)).status).toBe(401);
    const own = await fetch(taskUrl);
    expect(own.status).toBe(200);
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(JPEG);

    // A second task: one reject among the masters fails it and punishes the slave.
    const second = await Peer.open(`${WS}/control/${controllerKey}`);
    second.send({ type: "hello", v: 1, agent: "test-controller-2" });
    await second.expect("tasks");
    controller.send({ type: "task.propose", bridge: bridgeId, text: "Tidy up", punish: 7 });
    const proposed = (await second.expect("task", frame => (frame.task as Frame).status === "voting")).task as Frame;
    expect(proposed.punish).toBe(7);
    const failId = String(proposed.id);
    second.send({ type: "vote", request: failId, approve: true });
    await bridge.expect("task", frame => (frame.task as Frame).id === failId);
    expect((await fetch(`${HTTP}/bridge/${joinKey}/${bridgeHttp}/task/${failId}`, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: PNG,
    })).status).toBe(200);
    await controller.expect("task", frame => (frame.task as Frame).id === failId && (frame.task as Frame).status === "review");
    controller.send({ type: "vote", request: failId, approve: true });
    await second.expect("task", frame => ((frame.task as Frame).review as Frame | null)?.approve === 1);
    // One reject decides a veto vote at once, without waiting for the 30 s window.
    second.send({ type: "vote", request: failId, approve: false });
    const failed = (await controller.expect("task", frame => (frame.task as Frame).status === "failed")).task as Frame;
    expect(failed.review).toMatchObject({ approve: 1, reject: 1 });
    expect(await bridge.expect("task", frame => (frame.task as Frame).status === "failed")).toMatchObject({ task: { id: failId } });
    const punish = await bridge.expect("punish");
    expect(Number(punish.until)).toBeGreaterThan(Date.now());
    expect(await controller.expect("punish")).toMatchObject({ bridge: bridgeId });
    // The rejected proof stays viewable.
    expect((await fetch(`${HTTP}/control/${controllerKey}/task/${failId}`)).status).toBe(200);

    // The slave leaving drops the tasks and their photos.
    bridge.close();
    const removed = new Set([String((await controller.expect("task.removed")).id), String((await controller.expect("task.removed")).id)]);
    expect(removed).toEqual(new Set([taskId, failId]));
    expect((await fetch(`${HTTP}${done.photo}`)).status).toBe(404);
    controller.close();
    second.close();
  });

  test("photo requests: one reject among the masters rejects the photo (veto)", async () => {
    const channel = await api("POST", "/channels", { name: "veto", kind: "hub" });
    const joinKey = String(channel.deviceKey);
    const bridge = await Peer.open(`${WS}/device/${joinKey}`);
    bridge.send({ type: "hello", v: 1, agent: "test-bridge" });
    const welcome = await bridge.expect("welcome");
    const bridgeId = String(welcome.bridge);
    const bridgeHttp = String(welcome.bridgeHttp);
    const masters = await Promise.all([1, 2, 3].map(async n => {
      const peer = await Peer.open(`${WS}/control/${channel.controllerKey}`);
      peer.send({ type: "hello", v: 1, agent: `m${n}` });
      await peer.expect("welcome");
      return peer;
    }));
    const [a, b, c] = masters as [Peer, Peer, Peer];
    a.send({ type: "photo.request", bridge: bridgeId, seconds: 2, timeout: 30 });
    const request = String((await bridge.expect("photo.request")).request);
    expect((await fetch(`${HTTP}/bridge/${joinKey}/${bridgeHttp}/photo/${request}`, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: PNG,
    })).status).toBe(200);
    await a.expect("photo");
    a.send({ type: "vote", request, approve: true });
    await c.expect("vote", frame => frame.approve === 1);
    b.send({ type: "vote", request, approve: true });
    await c.expect("vote", frame => frame.approve === 2);
    const started = Date.now();
    c.send({ type: "vote", request, approve: false });
    // Decided by the reject: resolved at once, well inside the 5 s window.
    const verdict = await a.expect("verdict", frame => frame.request === request);
    expect(verdict).toMatchObject({ result: "rejected", approve: 2, reject: 1 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await bridge.expect("verdict")).toMatchObject({ result: "rejected" });
    expect(await bridge.expect("punish")).toMatchObject({ type: "punish" });
    for (const peer of masters) peer.close();
    bridge.close();
  });

  test("photo requests: all connected masters approving resolves at once; a master leaving re-checks", async () => {
    const channel = await api("POST", "/channels", { name: "early", kind: "hub" });
    const joinKey = String(channel.deviceKey);
    const bridge = await Peer.open(`${WS}/device/${joinKey}`);
    bridge.send({ type: "hello", v: 1, agent: "test-bridge" });
    const welcome = await bridge.expect("welcome");
    const bridgeId = String(welcome.bridge);
    const bridgeHttp = String(welcome.bridgeHttp);
    const open = async (agent: string) => {
      const peer = await Peer.open(`${WS}/control/${channel.controllerKey}`);
      peer.send({ type: "hello", v: 1, agent });
      await peer.expect("welcome");
      return peer;
    };
    const a = await open("a");
    const b = await open("b");
    const upload = async () => {
      a.send({ type: "photo.request", bridge: bridgeId, seconds: 1, timeout: 30 });
      const request = String((await bridge.expect("photo.request")).request);
      expect((await fetch(`${HTTP}/bridge/${joinKey}/${bridgeHttp}/photo/${request}`, {
        method: "PUT",
        headers: { "content-type": "image/png" },
        body: PNG,
      })).status).toBe(200);
      await a.expect("photo", frame => frame.request === request);
      return request;
    };

    // Both approve → approved without waiting for the 5 s window.
    const first = await upload();
    a.send({ type: "vote", request: first, approve: true });
    await b.expect("vote", frame => frame.request === first);
    b.send({ type: "vote", request: first, approve: true });
    expect(await a.expect("verdict", frame => frame.request === first)).toMatchObject({ result: "approved", approve: 2 });
    expect(await bridge.expect("verdict")).toMatchObject({ request: first, result: "approved" });

    // A approves, B leaves without voting → A is now every connected master, so it resolves.
    const second = await upload();
    a.send({ type: "vote", request: second, approve: true });
    await b.expect("vote", frame => frame.request === second);
    b.close();
    expect(await a.expect("verdict", frame => frame.request === second)).toMatchObject({ result: "approved", approve: 1 });
    a.close();
    bridge.close();
  });
});
