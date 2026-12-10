import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// End-to-end: index channels hand out temporary rooms (hub or direct, listed or private) that are deleted once empty
// for the grace period. The server runs with a short grace period so the test can watch a room expire.

const TOKEN = "test-token";
const PORT = 37000 + Math.floor(Math.random() * 2000);
const HTTP = `http://127.0.0.1:${PORT}`;
const WS = `ws://127.0.0.1:${PORT}`;
const GRACE_MS = 800;

type Frame = Record<string, unknown>;

const api = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${HTTP}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: ((await response.json()) as { data: Frame }).data };
};

const createRoom = (key: unknown, body: unknown) =>
  fetch(`${HTTP}/index/${String(key)}/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const listRooms = async (key: unknown) => (await (await fetch(`${HTTP}/index/${String(key)}`)).json()) as Frame & { rooms: Frame[] };

// Opens a socket and finishes its hello; resolves with the socket and its welcome frame.
const hello = (path: string, agent: string) =>
  new Promise<{ ws: WebSocket; welcome: Frame }>((resolve, reject) => {
    const ws = new WebSocket(`${WS}${path}`);
    ws.onopen = () => ws.send(JSON.stringify({ type: "hello", v: 1, agent }));
    ws.onmessage = event => {
      const frame = JSON.parse(String(event.data)) as Frame;
      if (frame.type === "welcome") resolve({ ws, welcome: frame });
    };
    ws.onerror = () => reject(new Error(`cannot open ${path}`));
  });

const closed = (ws: WebSocket) => new Promise<number>(resolve => (ws.onclose = event => resolve(event.code)));
const opens = (path: string) =>
  new Promise<boolean>(resolve => {
    const ws = new WebSocket(`${WS}${path}`);
    ws.onopen = () => {
      ws.close();
      resolve(true);
    };
    ws.onerror = () => resolve(false);
  });

let server: ReturnType<typeof Bun.spawn>;
let dataDir: string;

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "hummingbird-index-"));
  server = Bun.spawn(["bun", "run", "src/index.ts"], {
    cwd: join(import.meta.dir, "../.."),
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      ADMIN_TOKEN: TOKEN,
      DB_PATH: join(dataDir, "db.sqlite"),
      INDEX_ROOM_GRACE_MS: String(GRACE_MS),
      // Slaves leave at once here, so room emptiness is exact; slave resume is tested in slave-resume.test.ts.
      SLAVE_RESUME_GRACE_MS: "0",
    },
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

describe("index channels", () => {
  test("the index key lists and creates rooms, but opens no socket; room keys work like any channel", async () => {
    const { data: index } = await api("POST", "/channels", { name: "Lobby", kind: "index" });
    expect(index.kind).toBe("index");
    expect(await opens(`/control/${String(index.controllerKey)}`)).toBe(false);
    expect(await opens(`/device/${String(index.deviceKey)}`)).toBe(false);
    expect((await fetch(`${HTTP}/index/${"0".repeat(32)}`)).status).toBe(401);
    expect(await listRooms(index.deviceKey)).toEqual({ kind: "index", name: "Lobby", description: "", rooms: [] });

    const created = await createRoom(index.deviceKey, { name: "  Friday  ", kind: "hub" });
    expect(created.status).toBe(201);
    expect(created.headers.get("access-control-allow-origin")).toBe("*");
    const room = (await created.json()) as Frame;
    expect(room).toMatchObject({ name: "Friday", kind: "hub", listed: true, masters: 0, slaves: 0 });
    const secret = await createRoom(index.deviceKey, { name: "Private", kind: "direct", private: true });
    expect(await secret.json()).toMatchObject({ kind: "direct", listed: false });

    // Only listed rooms are shown; the private one is reachable through its keys only.
    const listed = await listRooms(index.deviceKey);
    expect(listed.rooms.map(entry => entry.name)).toEqual(["Friday"]);

    const master = await hello(`/control/${String(room.controllerKey)}`, "master");
    expect(master.welcome).toMatchObject({ kind: "hub", name: "Friday" });
    const slave = await hello(`/device/${String(room.deviceKey)}`, "slave");
    expect(slave.welcome.bridge).toBeString();
    expect((await listRooms(index.deviceKey)).rooms[0]).toMatchObject({ masters: 1, slaves: 1, emptySince: null });

    // The dashboard sees every room under its index, private ones too.
    const { data: state } = await api("GET", "/state");
    const rooms = (state.channels as Frame[]).filter(channel => channel.index === index.id);
    // A single channel has no name, even when the request sent one.
    expect(rooms.map(channel => [channel.name, channel.listed])).toEqual([["Friday", true], ["", false]]);

    // Rooms stay while someone is connected, even past the grace period.
    await Bun.sleep(GRACE_MS * 2);
    expect((await listRooms(index.deviceKey)).rooms).toHaveLength(1);

    // Once empty for the grace period, the room and its keys are gone.
    const masterClosed = closed(master.ws);
    const slaveClosed = closed(slave.ws);
    master.ws.close();
    slave.ws.close();
    await Promise.all([masterClosed, slaveClosed]);
    await Bun.sleep(GRACE_MS * 2);
    expect((await listRooms(index.deviceKey)).rooms).toEqual([]);
    expect(await opens(`/control/${String(room.controllerKey)}`)).toBe(false);
    const { data: after } = await api("GET", "/state");
    expect((after.channels as Frame[]).filter(channel => channel.index === index.id)).toEqual([]);
  });

  test("group rooms take an optional description, listed with the room and sent in the room's welcome", async () => {
    const { data: index } = await api("POST", "/channels", { name: "Described", kind: "index" });
    const created = await createRoom(index.deviceKey, { name: "Rules", kind: "hub", description: "  Be nice\r\nAsk first  " });
    expect(created.status).toBe(201);
    const room = (await created.json()) as Frame;
    expect(room.description).toBe("Be nice\nAsk first");
    await createRoom(index.deviceKey, { name: "Plain", kind: "direct" });
    expect((await listRooms(index.deviceKey)).rooms.map(entry => [entry.name, entry.description])).toEqual([
      ["Rules", "Be nice\nAsk first"],
      ["", ""],
    ]);
    const master = await hello(`/control/${String(room.controllerKey)}`, "master");
    expect(master.welcome.description).toBe("Be nice\nAsk first");
    master.ws.close();

    // A dashboard edit shows up in the listing.
    await api("PATCH", `/channels/${String(room.id)}`, { description: "Edited" });
    expect((await listRooms(index.deviceKey)).rooms[0]!.description).toBe("Edited");

    const statuses = await Promise.all(
      [
        { name: "Too long", kind: "hub", description: "x".repeat(501) },
        { name: "Bell", kind: "hub", description: "ring\u0007" },
        { name: "Number", kind: "hub", description: 5 },
        { name: "Direct", kind: "direct", description: "Not for single channels" },
      ].map(async body => (await createRoom(index.deviceKey, body)).status),
    );
    expect(statuses).toEqual([400, 400, 400, 400]);
    // An empty description is fine for either kind.
    expect((await createRoom(index.deviceKey, { name: "Empty", kind: "direct", description: "   " })).status).toBe(201);

    // A single channel's master gets its slave's profile (none yet); its slave gets the private upload ID.
    const single = (await (await createRoom(index.deviceKey, { name: "Solo", kind: "direct" })).json()) as Frame;
    const soloMaster = await hello(`/control/${String(single.controllerKey)}`, "master");
    expect(soloMaster.welcome).toMatchObject({ kind: "direct", bridges: [] });
    expect(soloMaster.welcome.description).toBeUndefined();
    const soloSlave = await hello(`/device/${String(single.deviceKey)}`, "slave");
    expect(soloSlave.welcome).toMatchObject({ single: true });
    expect(soloSlave.welcome.bridge).toMatch(/^[0-9a-f]{8}$/);
    expect(soloSlave.welcome.description).toBeUndefined();
    expect(soloSlave.welcome.bridgeHttp).toMatch(/^[0-9a-f]{64}$/);
    soloMaster.ws.close();
    soloSlave.ws.close();
  });

  test("the listing shows the profiles of each room's slaves; a single channel is named by its slave", async () => {
    const { data: index } = await api("POST", "/channels", { name: "Profiles", kind: "index" });
    const created = await createRoom(index.deviceKey, { kind: "direct" });
    expect(created.status).toBe(201);
    const single = (await created.json()) as Frame;
    expect(single).toMatchObject({ name: "", profiles: [] });
    const group = (await (await createRoom(index.deviceKey, { name: "Group", kind: "hub" })).json()) as Frame;

    // Each slave sets a name and a cover; only then does its profile appear.
    const join = async (deviceKey: unknown, name: string, description: string) => {
      const slave = await hello(`/device/${String(deviceKey)}`, "slave");
      slave.ws.send(JSON.stringify({ type: "profile", name, description }));
      const cover = await fetch(`${HTTP}/bridge/${String(deviceKey)}/${String(slave.welcome.bridgeHttp)}/cover`, {
        method: "PUT",
        headers: { "content-type": "image/png" },
        body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
      });
      expect(cover.status).toBe(200);
      return slave;
    };
    const alice = await join(single.deviceKey, "Alice", "Hi");
    const bob = await join(group.deviceKey, "Bob", "");
    const half = await hello(`/device/${String(group.deviceKey)}`, "no profile");

    const rooms = (await listRooms(index.deviceKey)).rooms;
    const [listedSingle, listedGroup] = rooms;
    expect(listedSingle).toMatchObject({ name: "Alice", slaves: 1, profiles: [{ name: "Alice", description: "Hi" }] });
    // A single channel's slave key went to its creator only (the create reply); the listing has just the master key.
    expect(single.deviceKey).toMatch(/^[0-9a-f]{32}$/);
    expect(listedSingle!.controllerKey).toBe(single.controllerKey);
    expect(listedSingle).not.toHaveProperty("deviceKey");
    expect(JSON.stringify(rooms)).not.toContain(String(single.deviceKey));
    // A group room's join key stays listed: any slave may join it from the index.
    expect(listedGroup!.deviceKey).toBe(group.deviceKey);
    // The masters see the same name in the welcome and the info route.
    const master = await hello(`/control/${String(single.controllerKey)}`, "master");
    expect(master.welcome.name).toBe("Alice");
    master.ws.close();
    expect(await (await fetch(`${HTTP}/control/${String(single.controllerKey)}/info`)).json()).toEqual({ name: "Alice", kind: "direct" });
    const cover = String((listedSingle!.profiles as Frame[])[0]!.cover);
    expect(cover).toStartWith(`/control/${String(single.controllerKey)}/cover/`);
    expect((await fetch(`${HTTP}${cover}`)).status).toBe(200);
    expect(listedGroup).toMatchObject({ name: "Group", slaves: 2, profiles: [{ name: "Bob", description: "" }] });
    expect(listedGroup!.profiles).toHaveLength(1);
    expect((await fetch(`${HTTP}${String((listedGroup!.profiles as Frame[])[0]!.cover)}`)).status).toBe(200);

    for (const peer of [alice, bob, half]) peer.ws.close();
  });

  test("bad room requests are refused", async () => {
    const { data: index } = await api("POST", "/channels", { name: "Strict", kind: "index" });
    const statuses = await Promise.all(
      [
        { kind: "hub" },
        { name: "", kind: "hub" },
        { name: "x".repeat(65), kind: "hub" },
        { name: "two\nlines", kind: "hub" },
        { name: "Room", kind: "index" },
        { name: "Room", kind: "hub", private: "yes" },
      ].map(async body => (await createRoom(index.deviceKey, body)).status),
    );
    expect(statuses).toEqual([400, 400, 400, 400, 400, 400]);
    const notJson = await fetch(`${HTTP}/index/${String(index.deviceKey)}/rooms`, { method: "POST", body: "{" });
    expect(notJson.status).toBe(400);
    expect((await createRoom("f".repeat(32), { name: "Room", kind: "hub" })).status).toBe(401);
  });

  test("deleting an index closes its rooms and their sockets; the dashboard can close a single room", async () => {
    const { data: index } = await api("POST", "/channels", { name: "Doomed", kind: "index" });
    const a = (await (await createRoom(index.deviceKey, { name: "A", kind: "direct" })).json()) as Frame;
    const b = (await (await createRoom(index.deviceKey, { name: "B", kind: "hub" })).json()) as Frame;

    expect((await api("DELETE", `/channels/${String(b.id)}`)).status).toBe(200);
    expect((await listRooms(index.deviceKey)).rooms.map(room => room.id)).toEqual([a.id]);

    const master = await hello(`/control/${String(a.controllerKey)}`, "master");
    const code = closed(master.ws);
    expect((await api("DELETE", `/channels/${String(index.id)}`)).status).toBe(200);
    expect(await code).toBe(4002);
    expect((await fetch(`${HTTP}/index/${String(index.deviceKey)}`)).status).toBe(401);
    const { data: state } = await api("GET", "/state");
    expect((state.channels as Frame[]).some(channel => channel.index === index.id)).toBe(false);
  });

  test("a browser opening the index link gets a hint, not the room keys", async () => {
    const { data: index } = await api("POST", "/channels", { name: "Shown", kind: "index" });
    const response = await fetch(`${HTTP}/index/${String(index.deviceKey)}`, { headers: { accept: "text/html" } });
    expect(response.headers.get("content-type")).toStartWith("text/plain");
    expect(await response.text()).toContain("Master or Slave app");
  });
});
