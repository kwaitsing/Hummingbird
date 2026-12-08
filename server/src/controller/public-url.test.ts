import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// End-to-end: with PUBLIC_URL set, pairing links use it instead of the host the request came in on.

const TOKEN = "test-token";
const PORT = 39000 + Math.floor(Math.random() * 2000);
const HTTP = `http://127.0.0.1:${PORT}`;
const PUBLIC_URL = "https://hb.example.com";
const CONTROLLER_APP_URL = "https://controller.example.com";

let server: ReturnType<typeof Bun.spawn>;
let dataDir: string;

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "hummingbird-public-url-"));
  server = Bun.spawn(["bun", "run", "src/index.ts"], {
    cwd: join(import.meta.dir, "../.."),
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      ADMIN_TOKEN: TOKEN,
      DB_PATH: join(dataDir, "db.sqlite"),
      // A trailing slash is accepted and dropped.
      PUBLIC_URL: `${PUBLIC_URL}/`,
      CONTROLLER_APP_URL,
      ENDDEV_APP_URL: "",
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

describe("PUBLIC_URL", () => {
  test("the dashboard state carries it", async () => {
    const response = await fetch(`${HTTP}/api/state`, { headers: { authorization: `Bearer ${TOKEN}` } });
    const { data } = (await response.json()) as { data: { publicUrl: string | null } };
    expect(data.publicUrl).toBe(PUBLIC_URL);
  });

  test("redirects rebuild the link on it, ignoring the request's host", async () => {
    const key = "a".repeat(32);
    const response = await fetch(`${HTTP}/control/${key}`, {
      redirect: "manual",
      headers: { "x-forwarded-host": "192.168.1.5:8080", "x-forwarded-proto": "http" },
    });
    expect(response.status).toBe(302);
    const link = `${PUBLIC_URL}/control/${key}`;
    expect(response.headers.get("location")).toBe(`${CONTROLLER_APP_URL}/#/pair?url=${encodeURIComponent(link)}`);
  });
});
