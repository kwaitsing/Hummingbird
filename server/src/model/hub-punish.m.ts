import { createPunishment, type PunishmentClock } from "@model/punishment.m";
import { broadcastControllers, devicesOf, send, sendDeviceOutput, type Link, type Room, type TimerHandle } from "@model/hub.m";
import { publishBridge } from "@model/hub-view.m";
import { lockPunished } from "@model/hub-lock.m";
import type { OutputLimits } from "@model/config.m";

const HOLD_DURATION_MS = 100;

const clock: PunishmentClock = {
  now: () => Date.now(),
  setTimeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: timer => clearTimeout(timer as TimerHandle),
};

// "Off" is the range minimum when it is positive, otherwise zero.
const offValue = (limits: OutputLimits) => (limits.value[0] > 0 ? limits.value[0] : 0);

// The hold duration is kept inside the device's configured duration range, as the relay does for controller commands.
const holdDuration = (limits: OutputLimits) => {
  if (!limits.duration) return HOLD_DURATION_MS;
  return Math.max(limits.duration[0], Math.min(limits.duration[1], HOLD_DURATION_MS));
};

// Every output feature of every device on the punished bridge, re-read on each burst so toys added during the
// punishment are included. "On" is the top of each configured range. A failure on one device must not spare the
// others, so each send is isolated.
const burst = (roomState: Room, link: Link, on: boolean) => {
  if (!link.ready) return;
  for (const device of devicesOf(roomState, link)) {
    for (const feature of device.features) {
      for (const [output, limits] of Object.entries(feature.output ?? {})) {
        const value = on ? limits.value[1] : offValue(limits);
        const duration = output === "hw_position_with_duration" ? holdDuration(limits) : undefined;
        try {
          sendDeviceOutput(device, feature.index, output, value, duration);
        } catch (error) {
          console.error("[punish] output failed", device.key, feature.index, output, error);
        }
      }
    }
  }
};

const finish = (roomState: Room, link: Link) => {
  if (link.ready) {
    send(link.socket, { type: "stop" });
    send(link.socket, { type: "punish.end" });
  }
  broadcastControllers(roomState, { type: "punish.end", bridge: link.bridgeId });
  publishBridge(roomState, link);
};

export const createLinkPunishment = (roomState: Room, link: Link) =>
  createPunishment(
    clock,
    Math.random,
    on => burst(roomState, link, on),
    () => finish(roomState, link),
  );

// The slave went away (hub-resume.m.ts): the punishment stops without ending and keeps the time that was left, so going
// offline does not run it out. Masters see the bridge without `punishing` until it resumes.
export const pausePunishment = (link: Link) => {
  const until = link.punishment?.until() ?? 0;
  if (!until) return;
  link.pausedPunishMs = Math.max(link.pausedPunishMs, until - Date.now());
  link.punishment!.cancel();
};

// The slave is back: the paused punishment continues for the time that was left (no new lock extension vote).
export const resumePunishment = (roomState: Room, link: Link) => {
  const left = link.pausedPunishMs;
  link.pausedPunishMs = 0;
  if (left <= 0 || !link.punishment) return;
  announcePunishment(roomState, link, link.punishment.start(left / 1000));
};

const announcePunishment = (roomState: Room, link: Link, until: number) => {
  // `devices` lists every toy of this slave that the bursts drive (all of them, not just one).
  send(link.socket, { type: "punish", until, devices: devicesOf(roomState, link).map(device => device.id) });
  broadcastControllers(roomState, { type: "punish", bridge: link.bridgeId, until });
  publishBridge(roomState, link);
};

// Starts a punishment, or extends the running one to the later end time. A slave that is away gets it on resume.
export const startPunishment = (roomState: Room, link: Link, seconds: number) => {
  if (!link.punishment || !link.bridgeId) return;
  if (link.away !== null) {
    const entering = link.pausedPunishMs === 0;
    link.pausedPunishMs = Math.max(link.pausedPunishMs, seconds * 1000);
    publishBridge(roomState, link);
    if (entering) lockPunished(roomState, link);
    return;
  }
  const entering = link.punishment.until() === 0;
  const until = link.punishment.start(seconds);
  announcePunishment(roomState, link, until);
  // Entering punish mode with a chastity lock on starts the masters' vote on extending it.
  if (entering) lockPunished(roomState, link);
};
