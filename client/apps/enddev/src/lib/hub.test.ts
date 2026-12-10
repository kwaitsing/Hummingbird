import { describe, expect, test } from "bun:test";
import { Hub, parseName, type ProfileStore, type StoredProfile } from "./hub";
import type { Wire } from "./protocol";

const memoryStore = (): ProfileStore => {
  let saved: StoredProfile | undefined;
  return { get: async () => saved, put: async (profile) => { saved = profile; } };
};

const setup = () => {
  const sent: Wire[] = [];
  const hub = new Hub(memoryStore());
  hub.attach((message) => sent.push(message), () => null);
  const notices: string[] = [];
  hub.notify = (message) => notices.push(message);
  return { hub, sent, notices };
};

describe("profile name", () => {
  test("trims and counts code points, 1 to 32", () => {
    expect(parseName("  Alice  ")).toBe("Alice");
    expect(parseName("a".repeat(32))).toBe("a".repeat(32));
    expect(parseName("é".repeat(32))).toBe("é".repeat(32));
    expect(parseName("🙂".repeat(32))).toBe("🙂".repeat(32));
  });
  test("rejects empty, blank and too long names", () => {
    expect(parseName("")).toBeNull();
    expect(parseName("   ")).toBeNull();
    expect(parseName("a".repeat(33))).toBeNull();
    expect(parseName("🙂".repeat(33))).toBeNull();
  });
});

describe("hub state", () => {
  test("waits for cover upload before announcing a complete profile", async () => {
    const originalFetch = globalThis.fetch;
    let finish!: (response: Response) => void;
    const urls: string[] = [];
    globalThis.fetch = Object.assign(
      (url: string | URL | Request) => {
        urls.push(String(url));
        return new Promise<Response>((resolve) => { finish = resolve; });
      },
      { preconnect: originalFetch.preconnect },
    );
    try {
      const hub = new Hub(memoryStore());
      hub.name = "Alice";
      hub.cover = new Blob(["cover"]);
      hub.attach(() => {}, () => "http://localhost/bridge/key");
      let announced = 0;
      hub.onProfileReady = () => { announced++; };
      hub.welcome("bridge1", null, "a".repeat(64));
      expect(urls).toEqual([`http://localhost/bridge/key/${"a".repeat(64)}/cover`]);
      expect(hub.profileReady).toBe(false);
      expect(announced).toBe(0);
      finish(new Response(null, { status: 200 }));
      await Bun.sleep(0);
      expect(hub.profileReady).toBe(true);
      expect(announced).toBe(1);
      hub.welcome("bridge2", null, "b".repeat(64));
      expect(urls[1]).toBe(`http://localhost/bridge/key/${"b".repeat(64)}/cover`);
      expect(hub.profileReady).toBe(false);
      hub.reset();
      finish(new Response(null, { status: 200 }));
      await Bun.sleep(0);
      expect(hub.profileReady).toBe(false);
      expect(announced).toBe(1);
      await hub.fetchTaskPhoto("task");
      expect(urls).toHaveLength(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("welcome with a bridge id enters hub mode, and sends the name when set", () => {
    const { hub, sent } = setup();
    hub.name = "Alice";
    hub.welcome("0a1b2c3d", null, "a".repeat(64));
    expect(hub.bridgeId).toBe("0a1b2c3d");
    expect(hub.profileRequired).toBe(true);
    expect(sent).toEqual([{ type: "profile", name: "Alice", description: "" }]);
  });

  test("a direct welcome with a private ID requires the profile too, without hub features or a channel name", () => {
    const { hub, sent } = setup();
    hub.name = "Alice";
    hub.welcome(null, null, "a".repeat(64));
    expect(hub.bridgeId).toBeNull();
    expect(hub.profileRequired).toBe(true);
    expect(hub.hubName).toBeNull();
    expect(hub.hubDescription).toBeNull();
    expect(sent).toEqual([{ type: "profile", name: "Alice", description: "" }]);
  });

  test("the profile description is saved, sent with the name, and restored on load", async () => {
    const store = memoryStore();
    const sent: Wire[] = [];
    const hub = new Hub(store);
    hub.attach((message) => sent.push(message), () => null);
    hub.name = "Alice";
    hub.welcome("0a1b2c3d", null, "a".repeat(64));
    expect(hub.setDescription("  Likes tasks\r\nand rules  ")).toBe(true);
    expect(sent.at(-1)).toEqual({ type: "profile", name: "Alice", description: "Likes tasks\nand rules" });
    expect(hub.setDescription("x".repeat(201))).toBe(false);
    expect(hub.setDescription("bell\u0007")).toBe(false);
    expect(hub.description).toBe("Likes tasks\nand rules");
    await Bun.sleep(0);
    const restored = new Hub(store);
    await restored.load();
    expect(restored.description).toBe("Likes tasks\nand rules");
  });

  test("the hub description comes with the welcome and updates live", () => {
    const { hub } = setup();
    hub.welcome("0a1b2c3d", "Group", "a".repeat(64), "Rules");
    expect(hub.hubDescription).toBe("Rules");
    hub.handle({ type: "hub.name", name: "Group", description: "New rules" });
    expect(hub.hubDescription).toBe("New rules");
    hub.handle({ type: "hub.name", name: "Renamed" });
    expect(hub.hubName).toBe("Renamed");
    expect(hub.hubDescription).toBe("New rules");
    hub.reset();
    expect(hub.hubDescription).toBeNull();
    hub.welcome(null, "Group", null, "Rules");
    expect(hub.hubDescription).toBeNull();
  });

  test("a single channel's welcome: hub features (bridge id), flagged single, without a group name", () => {
    const { hub, sent } = setup();
    hub.name = "Alice";
    hub.welcome("0a1b2c3d", null, "a".repeat(64), null, true);
    expect(hub.single).toBe(true);
    expect(hub.bridgeId).toBe("0a1b2c3d");
    expect(hub.hubName).toBeNull();
    expect(sent).toEqual([{ type: "profile", name: "Alice", description: "" }]);
    hub.reset();
    expect(hub.single).toBe(false);
  });

  test("a direct welcome from an older server (no private ID) needs no profile and sends nothing", () => {
    const { hub, sent } = setup();
    hub.name = "Alice";
    hub.welcome(null);
    expect(hub.bridgeId).toBeNull();
    expect(hub.profileRequired).toBe(false);
    expect(sent).toEqual([]);
  });

  test("reset leaves hub mode and clears the request and punishment", () => {
    const { hub } = setup();
    hub.welcome("0a1b2c3d");
    hub.handle({ type: "photo.request", request: "r1", deadline: Date.now() + 30_000 });
    hub.handle({ type: "punish", until: Date.now() + 5_000 });
    hub.reset();
    expect(hub.bridgeId).toBeNull();
    expect(hub.request).toBeNull();
    expect(hub.punishing).toBeNull();
  });

  test("photo.request opens a request, and a timeout closes it with a notice", () => {
    const { hub, notices } = setup();
    hub.welcome("0a1b2c3d");
    hub.handle({ type: "photo.request", request: "r1", deadline: 123 });
    expect(hub.request).toEqual({ id: "r1", deadline: 123, sending: false, sent: false });
    hub.handle({ type: "photo.timeout", request: "other" });
    expect(hub.request).not.toBeNull();
    hub.handle({ type: "photo.timeout", request: "r1" });
    expect(hub.request).toBeNull();
    expect(notices).toEqual(["Timed out"]);
  });

  test("verdict reports the result and closes a matching request", () => {
    const { hub, notices } = setup();
    hub.handle({ type: "photo.request", request: "r1", deadline: 123 });
    hub.handle({ type: "verdict", request: "r1", result: "rejected" });
    expect(hub.request).toBeNull();
    hub.handle({ type: "verdict", request: "r2", result: "approved" });
    expect(notices).toEqual(["Rejected", "Approved"]);
  });

  test("punish and punish.end set and clear the punishment", () => {
    const { hub } = setup();
    hub.handle({ type: "punish", until: 999 });
    expect(hub.punishing).toBe(999);
    hub.handle({ type: "punish.end" });
    expect(hub.punishing).toBeNull();
  });

  test("refuse sends photo.reject for the open request and closes it", () => {
    const { hub, sent } = setup();
    hub.welcome("0a1b2c3d");
    hub.handle({ type: "photo.request", request: "r1", deadline: Date.now() + 30_000 });
    hub.refuse();
    expect(sent).toContainEqual({ type: "photo.reject", request: "r1" });
    expect(hub.request).toBeNull();
  });

  test("refuse does nothing without a request", () => {
    const { hub, sent } = setup();
    hub.refuse();
    expect(sent).toEqual([]);
  });
});

describe("resume after a dropped connection", () => {
  const task = { id: "t1", text: "Stretch", status: "assigned", assignedAt: 1, due: null, photo: false, reviewDeadline: null };

  test("the same link comes back with its tasks, quietly; the resume id goes into the hello", () => {
    const { hub, notices } = setup();
    hub.welcome("0a1b2c3d", null, "a".repeat(64));
    hub.handle({ type: "task", task });
    hub.handle({ type: "photo.request", request: "r1", deadline: 100 });
    expect(notices.length).toBe(1);
    const alerts: string[] = [];
    hub.alert = (alert) => alerts.push(alert.tag);

    hub.reset();
    expect(hub.tasks).toEqual([]);
    expect(hub.resumeId).toBe("a".repeat(64));

    hub.welcome("0a1b2c3d", null, "a".repeat(64));
    expect(hub.tasks.map((candidate) => candidate.id)).toEqual(["t1"]);
    // The server re-sends both: no new alerts.
    hub.handle({ type: "task", task });
    hub.handle({ type: "photo.request", request: "r1", deadline: 200 });
    expect(alerts).toEqual([]);
    expect(notices.length).toBe(1);
    expect(hub.request?.deadline).toBe(200);
  });

  test("a new link (grace period over) starts empty, and a new pairing forgets the old link", () => {
    const { hub } = setup();
    hub.welcome("0a1b2c3d", null, "a".repeat(64));
    hub.handle({ type: "task", task });
    hub.reset();
    hub.welcome("99999999", null, "b".repeat(64));
    expect(hub.tasks).toEqual([]);
    hub.reset();
    hub.forgetResume();
    expect(hub.resumeId).toBeNull();
  });
});
