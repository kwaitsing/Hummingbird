import { describe, expect, test } from "bun:test";
import { parseIndexListing, parseIndexRoom, parseRoomDescription, parseRoomName } from "../src/index-rooms";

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
