import { timingSafeEqual } from "node:crypto";
import { env } from "@misc/env";
import {
  devicesOf,
  dropEmptyRoom,
  linkKeyOf,
  removeDevice,
  type Link,
  type Room,
} from "@model/hub.m";
import { releaseLink } from "@model/link.m";
import { publishDevices } from "@model/control.m";
import { bridgeHttpId } from "@model/bridge-access.m";
import { hashSlave, SLAVE_TOKEN, slaveOf } from "@model/hub-lock-store.m";
import { pauseAnswer, resumeAnswer } from "@model/hub-photo.m";
import { pausePunishment, resumePunishment } from "@model/hub-punish.m";
import { resumeTasks } from "@model/hub-task.m";
import { publishBridge } from "@model/hub-view.m";

// Slave resume. A slave on a flaky network loses its socket often; without this every drop would remove it with its
// tasks, open photo request and punishment, and give it a new id. Instead its link stays in the room as "away" for
// SLAVE_RESUME_GRACE_MS, and a new connection that proves it is the same slave takes it over:
// - `hello.resume`: the private HTTP id (welcome.bridgeHttp) of the link to resume, or
// - `hello.slave`: the slave token of that link (also sent by older Slave apps, which therefore resume as well).
// The resumed link keeps its public id, private HTTP id, profile, cover, tasks, photo request and punishment.
// Time the slave must act on does not run while it is away: the photo answer wait, task time limits and the punishment
// are paused and continue on resume. Masters' votes (photo vote, task proposals and reviews, lock votes) keep running.
// A link still open on the server (half-open socket the slave gave up on) can be taken over the same way; its old
// socket is closed with 4000 "replaced".

const CLOSE_REPLACED = 4000;

const sameSecret = (presented: string, expected: string) =>
  presented.length === expected.length && timingSafeEqual(Buffer.from(presented), Buffer.from(expected));

// The handshaken link `hello` asks to resume, if any. Only links of the same kind (hub bridge or direct slave).
export const resumableLink = (roomState: Room, link: Link, hello: Record<string, unknown>): Link | undefined => {
  if (env.SLAVE_RESUME_GRACE_MS <= 0) return;
  const { resume, slave } = hello;
  const byId = typeof resume === "string" && /^[0-9a-f]{64}$/.test(resume) ? resume : null;
  const byToken = typeof slave === "string" && SLAVE_TOKEN.test(slave) ? hashSlave(slave) : null;
  if (byId === null && byToken === null) return;
  for (const other of roomState.links.values()) {
    if (other === link || !other.ready || other.single !== link.single) continue;
    if (byId !== null && sameSecret(byId, bridgeHttpId(other))) return other;
    if (byToken !== null && slaveOf(other) === byToken) return other;
  }
};

// The slave's socket is gone: keep its place for the grace period. Its toys leave (they are disconnected anyway and
// are announced again on resume), and what it must act on is paused.
export const suspendLink = (roomState: Room, link: Link) => {
  link.away = Date.now();
  clearTimeout(link.timer);
  const devices = devicesOf(roomState, link);
  for (const device of devices) removeDevice(roomState, device);
  if (devices.length) publishDevices(roomState);
  pausePunishment(link);
  pauseAnswer(link);
  link.timer = setTimeout(() => {
    if (roomState.links.get(linkKeyOf(link)) !== link || link.away === null) return;
    releaseLink(roomState, link);
    dropEmptyRoom(roomState.channelId, roomState);
  }, env.SLAVE_RESUME_GRACE_MS);
  publishBridge(roomState, link);
};

// Moves the new connection's socket onto the link it resumes; the new, not yet handshaken link is dropped. Returns
// the resumed link. A link that was still open is suspended first and its old socket closed as replaced.
export const takeOver = (roomState: Room, fresh: Link, target: Link, agent: string): Link => {
  roomState.links.delete(linkKeyOf(fresh));
  clearTimeout(fresh.timer);
  fresh.punishment?.cancel();
  const oldSocket = target.socket;
  const wasOpen = target.away === null;
  if (wasOpen) suspendLink(roomState, target);
  clearTimeout(target.timer);
  target.timer = undefined;
  // Switch sockets before closing the old one: its close handler must not find (and suspend) the link again.
  target.socket = fresh.socket;
  target.agent = agent;
  if (wasOpen) oldSocket.close(CLOSE_REPLACED, "replaced");
  return target;
};

// After the resumed link's welcome: paused things continue and the slave gets its state again.
export const resumeLink = (roomState: Room, link: Link) => {
  const since = link.away ?? Date.now();
  link.away = null;
  resumePunishment(roomState, link);
  resumeAnswer(roomState, link);
  resumeTasks(roomState, link, since);
  publishBridge(roomState, link);
};
