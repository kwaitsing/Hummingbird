import { describe, expect, test } from "bun:test";
import { buildDeepLink, parsePairingUrl, readDeepLink, redactPairing, shareLink } from "../src/pairing";

const key = "a1b2c3d4e5f60123456789abcdefabcd";
describe("pairing URLs", () => {
  test("canonicalizes and redacts", () => {
    const result = parsePairingUrl(`  wss://EXAMPLE.com/control/${key.toUpperCase()}/  `, "control");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pairing.url).toBe(`wss://example.com/control/${key}`);
    expect(redactPairing(result.pairing)).toBe("example.com/control/a1b2…");
  });
  test("rewrites old /buttplug Master links to /control", () => {
    for (const link of [`https://example.com/buttplug/${key}`, `wss://example.com/buttplug/${key}`]) {
      const result = parsePairingUrl(link, "control");
      expect(result.ok && result.pairing).toEqual({ kind: "control", url: `wss://example.com/control/${key}`, host: "example.com", key });
    }
    expect(parsePairingUrl(`https://example.com/buttplug/${key}`, "device").ok).toBe(false);
  });
  test("accepts app deep links (dashboard QR codes) and validates the wrapped address", () => {
    const ws = `ws://192.168.1.20:8080/device/${key}`;
    for (const link of [
      `http://192.168.1.20:7092#/pair?url=${encodeURIComponent(ws)}`,      // dashboard form (no slash)
      buildDeepLink("https://dev.example/", ws),                              // app form (/#/pair)
    ]) {
      const result = parsePairingUrl(link, "device");
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.pairing.url).toBe(ws);
    }
    // Wrong kind, empty, non-ws inner address and nested deep links are rejected.
    expect(parsePairingUrl(`http://a#/pair?url=${encodeURIComponent(ws)}`, "control").ok).toBe(false);
    expect(parsePairingUrl("http://a#/pair?url=").ok).toBe(false);
    expect(parsePairingUrl(`http://a#/pair?url=${encodeURIComponent("javascript:alert(1)")}`).ok).toBe(false);
    const nested = `http://a#/pair?url=${encodeURIComponent(`http://b#/pair?url=${encodeURIComponent(ws)}`)}`;
    expect(parsePairingUrl(nested).ok).toBe(false);
    // The redirect from a scanned http link wraps the http form itself.
    const viaRedirect = parsePairingUrl(`http://app#/pair?url=${encodeURIComponent(`https://h/device/${key}`)}`, "device");
    expect(viaRedirect.ok && viaRedirect.pairing.url).toBe(`wss://h/device/${key}`);
  });
  test("accepts plain http(s) links and connects over ws(s)", () => {
    for (const [link, ws] of [
      [`http://192.168.1.20:8080/control/${key}`, `ws://192.168.1.20:8080/control/${key}`],
      [`https://example.com/device/${key.toUpperCase()}/`, `wss://example.com/device/${key}`],
    ] as const) {
      const result = parsePairingUrl(link);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.pairing.url).toBe(ws);
      expect(shareLink(result.pairing)).toBe(link.replace(key.toUpperCase(), key).replace(/\/$/, ""));
    }
  });
  test("rejects invalid URLs, schemes, credentials, query, fragments, paths and keys", () => {
    for (const url of ["not a url", `ftp://x/buttplug/${key}`, `https://x/buttplug/${key}?q=1`, `wss://u:p@x/buttplug/${key}`,
      `wss://x/buttplug/${key}?q=1`, `wss://x/buttplug/${key}#x`, `wss://x/other/${key}`,
      "ws://x/device/short", `ws://x/buttplug/${key}/extra`]) {
      expect(parsePairingUrl(url).ok).toBe(false);
    }
    expect(parsePairingUrl(`ws://x/device/${key}`, "control").ok).toBe(false);
    expect(parsePairingUrl(`ws://x/device/${key}`, "device").ok).toBe(true);
  });
  test("deep link round trip and non-pair fragments", () => {
    const url = `ws://localhost:3000/control/${key}`;
    const link = buildDeepLink("https://app.example/", url);
    expect(link).toBe(`https://app.example/#/pair?url=${encodeURIComponent(url)}`);
    expect(readDeepLink(new URL(link).hash)).toBe(url);
    expect(readDeepLink("#/patterns")).toBeNull();
    expect(readDeepLink("#/pair?other=1")).toBeNull();
  });
});

describe("index links", () => {
  test("parse as their own kind and give the room addresses on the same server", async () => {
    const { pairingOn } = await import("../src/pairing");
    const result = parsePairingUrl(`https://example.com/index/${key}`);
    expect(result.ok && result.pairing).toEqual({ kind: "index", url: `wss://example.com/index/${key}`, host: "example.com", key });
    if (!result.ok) return;
    expect(shareLink(result.pairing)).toBe(`https://example.com/index/${key}`);
    const room = "0".repeat(32);
    expect(pairingOn(result.pairing, "control", room).url).toBe(`wss://example.com/control/${room}`);
    expect(pairingOn(result.pairing, "device", room).url).toBe(`wss://example.com/device/${room}`);
    expect(() => pairingOn(result.pairing, "device", "nope")).toThrow();
  });
  test("are refused where a room address is expected, and vice versa", () => {
    const index = parsePairingUrl(`http://h/index/${key}`, "device");
    expect(index.ok).toBe(false);
    if (!index.ok) expect(index.reason).toContain("index link");
    const device = parsePairingUrl(`http://h/device/${key}`, "index");
    expect(device.ok).toBe(false);
    if (!device.ok) expect(device.reason).toBe("This is not an index link");
  });
});
