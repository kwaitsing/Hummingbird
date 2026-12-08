import { describe, expect, test } from "bun:test";
import { parseIndexListing, parseIndexRoom, parseRoomDescription, parseRoomName, roomImageUrl, roomTitle } from "../src/index-rooms";
import { parsePairingUrl } from "../src/pairing";
import { roomLinks } from "../src/index-browser";

const room = {
  id: "r1",
  name: "Friday",
  description: "Be nice",
  kind: "hub",
  listed: true,
  controllerKey: "a".repeat(32),
  deviceKey: "b".repeat(32),
  masters: 1,
  slaves: 2,
  profiles: [{ name: "Alice", description: "Hi", cover: "/control/k/cover/a1b2c3d4?v=1" }],
  createdAt: 1,
  emptySince: null,
};

describe("index replies", () => {
  test("accept the server's listing and rooms", () => {
    expect(parseIndexListing({ kind: "index", name: "Lobby", description: "Hi", rooms: [room] })).toEqual({ name: "Lobby", description: "Hi", rooms: [room] });
    expect(parseIndexRoom({ ...room, kind: "direct", listed: false, emptySince: 5 })).toMatchObject({ kind: "direct", emptySince: 5 });
  });
  test("reject malformed rooms and listings", () => {
    for (const bad of [{ ...room, kind: "index" }, { ...room, controllerKey: "x" }, { ...room, masters: -1 }, { ...room, listed: "yes" }, null]) {
      expect(parseIndexRoom(bad)).toBeNull();
    }
    expect(parseIndexListing({ kind: "hub", name: "x", rooms: [] })).toBeNull();
    expect(parseIndexListing({ kind: "index", name: "x", rooms: [{ ...room, deviceKey: 1 }] })).toBeNull();
    expect(parseIndexRoom({ ...room, deviceKey: "x" })).toBeNull();
  });
  test("a listed single channel comes without its slave key, which only its creator gets", () => {
    const { deviceKey: _, ...listed } = room;
    const single = parseIndexRoom({ ...listed, name: "", kind: "direct" });
    expect(single).not.toBeNull();
    expect(single).not.toHaveProperty("deviceKey");
    const parsed = parsePairingUrl(`https://example.com/index/${"c".repeat(32)}`, "index");
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(roomLinks(parsed.pairing, single!)).toEqual({ master: `https://example.com/control/${"a".repeat(32)}`, slave: null });
    expect(roomLinks(parsed.pairing, parseIndexRoom(room)!).slave).toBe(`https://example.com/device/${"b".repeat(32)}`);
  });
  test("slave profiles: parsed, defaulted for older servers, and malformed ones refused", () => {
    const { profiles: _, ...old } = room;
    expect(parseIndexRoom(old)?.profiles).toEqual([]);
    expect(parseIndexRoom({ ...room, profiles: [{ name: "Bob", cover: "/c" }] })?.profiles).toEqual([{ name: "Bob", description: "", cover: "/c" }]);
    expect(parseIndexRoom({ ...room, profiles: [{ name: "Bob" }] })).toBeNull();
    expect(parseIndexRoom({ ...room, profiles: "x" })).toBeNull();
  });
  test("a single channel is titled by its slave, and covers resolve on the index's server", () => {
    const single = parseIndexRoom({ ...room, name: "", kind: "direct" })!;
    expect(roomTitle(single)).toBe("Alice");
    expect(roomTitle({ ...single, profiles: [] })).toBeNull();
    expect(roomTitle(parseIndexRoom(room)!)).toBe("Friday");
    const parsed = parsePairingUrl(`https://example.com/index/${"c".repeat(32)}`, "index");
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(roomImageUrl(parsed.pairing, "/control/k/slave/cover?v=2")).toBe("https://example.com/control/k/slave/cover?v=2");
  });
  test("older servers without descriptions still parse, as an empty description", () => {
    const { description: _, ...old } = room;
    expect(parseIndexRoom(old)?.description).toBe("");
    expect(parseIndexRoom({ ...room, description: 3 })).toBeNull();
  });
  test("room descriptions follow the server's rule", () => {
    expect(parseRoomDescription("  a\r\nb  ")).toBe("a\nb");
    expect(parseRoomDescription("🍑".repeat(500))).toBe("🍑".repeat(500));
    expect(parseRoomDescription("🍑".repeat(501))).toBeNull();
    expect(parseRoomDescription("bell\u0007")).toBeNull();
  });
  test("room names follow the server's rule", () => {
    expect(parseRoomName("  Friday  ")).toBe("Friday");
    expect(parseRoomName("🍑".repeat(64))).toBe("🍑".repeat(64));
    expect(parseRoomName("🍑".repeat(65))).toBeNull();
    expect(parseRoomName("two\nlines")).toBeNull();
    expect(parseRoomName("   ")).toBeNull();
  });
});
