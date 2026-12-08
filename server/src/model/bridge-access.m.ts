import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Link, Room } from "@model/hub.m";

// Public bridge IDs identify targets in Master messages. This separate capability is sent only to the owning Slave
// (hub bridges and the slave of a direct channel alike) and expires with its WebSocket link.
const privateIds = new WeakMap<Link, string>();

export const bridgeHttpId = (link: Link): string => {
  let id = privateIds.get(link);
  if (!id) {
    id = randomBytes(32).toString("hex");
    privateIds.set(link, id);
  }
  return id;
};

// The ready link (hub bridge or direct slave) holding this private HTTP ID.
export const privateLink = (room: Room, id: string): Link | undefined => {
  if (!/^[0-9a-f]{64}$/.test(id)) return;
  const presented = Buffer.from(id, "hex");
  for (const link of room.links.values()) {
    if (!link.ready) continue;
    const expected = privateIds.get(link);
    if (expected && timingSafeEqual(presented, Buffer.from(expected, "hex"))) return link;
  }
};
