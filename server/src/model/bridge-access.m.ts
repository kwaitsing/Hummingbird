import { randomBytes, timingSafeEqual } from "node:crypto";
import { isBridgeLink, type BridgeLink, type Room } from "@model/hub.m";

// Public bridge IDs identify targets in Master messages. This separate capability is
// sent only to the owning Slave and expires with its WebSocket link.
const privateIds = new WeakMap<BridgeLink, string>();

export const bridgeHttpId = (link: BridgeLink): string => {
  let id = privateIds.get(link);
  if (!id) {
    id = randomBytes(32).toString("hex");
    privateIds.set(link, id);
  }
  return id;
};

export const privateBridge = (room: Room, id: string): BridgeLink | undefined => {
  if (!/^[0-9a-f]{64}$/.test(id)) return;
  const presented = Buffer.from(id, "hex");
  for (const link of room.links.values()) {
    if (!isBridgeLink(link) || !link.ready) continue;
    const expected = privateIds.get(link);
    if (expected && timingSafeEqual(presented, Buffer.from(expected, "hex"))) return link;
  }
};
