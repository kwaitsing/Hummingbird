import { describe, expect, test } from "bun:test";
import {
  cleanServerName,
  fallbackNameOf,
  fallbackServerName,
  fetchServerInfo,
  infoUrlFor,
  isAutoNamed,
  parseServerInfo,
  withServerName,
} from "../src/lib/server-name";

const KEY = "5cdd0123456789abcdef0123456789ab";
const URL_WS = `ws://192.168.6.152:8080/control/${KEY}`;
const FALLBACK = "192.168.6.152:8080 · 5cdd";

describe("server display names", () => {
  test("fallback label and info URL", () => {
    expect(fallbackServerName("192.168.6.152:8080", KEY)).toBe(FALLBACK);
    expect(fallbackNameOf(URL_WS)).toBe(FALLBACK);
    expect(fallbackNameOf("not a url")).toBeNull();
    expect(infoUrlFor(URL_WS)).toBe(`http://192.168.6.152:8080/control/${KEY}/info`);
    expect(infoUrlFor(`wss://example.com/control/${KEY}/`)).toBe(`https://example.com/control/${KEY}/info`);
  });

  test("only automatic names are replaced", () => {
    expect(isAutoNamed({ name: FALLBACK, url: URL_WS })).toBe(true);
    // Saved before the flag existed, with a name the user typed.
    expect(isAutoNamed({ name: "My room", url: URL_WS })).toBe(false);
    expect(isAutoNamed({ name: "Friday", url: URL_WS, named: false })).toBe(true);
    expect(isAutoNamed({ name: FALLBACK, url: URL_WS, named: true })).toBe(false);

    const auto = { name: FALLBACK, url: URL_WS, named: false };
    expect(withServerName(auto, "  Friday group ")).toEqual({ ...auto, name: "Friday group" });
    expect(withServerName({ ...auto, named: true }, "Friday group").name).toBe(FALLBACK);
    expect(withServerName({ name: FALLBACK, url: URL_WS }, "Friday")).toEqual({ name: "Friday", url: URL_WS, named: false });
    // Unusable names keep the current one (same object, so callers can skip the write).
    expect(withServerName(auto, "  ")).toBe(auto);
    expect(withServerName(auto, undefined)).toBe(auto);
    expect(withServerName(auto, FALLBACK)).toBe(auto);
  });

  test("parses the info reply", () => {
    expect(parseServerInfo({ name: "Edge", kind: "direct" })).toEqual({ name: "Edge", kind: "direct" });
    expect(parseServerInfo({ name: "", kind: "hub" })).toBeNull();
    expect(parseServerInfo({ name: "x", kind: "other" })).toBeNull();
    expect(cleanServerName("x".repeat(65))).toBeNull();
  });

  test("fetchServerInfo falls back to null on errors and timeouts", async () => {
    const ok = (async () => new Response(JSON.stringify({ name: "Hub", kind: "hub" }))) as unknown as typeof fetch;
    expect(await fetchServerInfo(URL_WS, 1000, ok)).toEqual({ name: "Hub", kind: "hub" });
    const denied = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch;
    expect(await fetchServerInfo(URL_WS, 1000, denied)).toBeNull();
    const hanging = ((_: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch;
    expect(await fetchServerInfo(URL_WS, 20, hanging)).toBeNull();
  });
});
