import { expect, test } from "bun:test";
import { awaitingPong, heartbeatStep, newHeartbeat, HANDSHAKE_WITHIN_MS, PING_AFTER_MS, PONG_WITHIN_MS } from "./heartbeat";

test("no welcome within 35 s of opening is a timeout", () => {
  const state = newHeartbeat(1000);
  expect(heartbeatStep(state, 1000 + HANDSHAKE_WITHIN_MS - 1)).toBe("idle");
  expect(heartbeatStep(state, 1000 + HANDSHAKE_WITHIN_MS)).toBe("timeout");
});

test("pings after 15 s of silence and times out 20 s after an unanswered ping", () => {
  const state = { ...newHeartbeat(0), ready: true };
  expect(heartbeatStep(state, PING_AFTER_MS - 1)).toBe("idle");
  expect(heartbeatStep(state, PING_AFTER_MS)).toBe("ping");
  state.lastPing = PING_AFTER_MS;
  expect(awaitingPong(state)).toBe(true);
  expect(heartbeatStep(state, PING_AFTER_MS + PONG_WITHIN_MS - 1)).toBe("idle");
  expect(heartbeatStep(state, PING_AFTER_MS + PONG_WITHIN_MS)).toBe("timeout");
});

test("any message answers the ping", () => {
  const state = { ...newHeartbeat(0), ready: true, lastPing: 15_000 };
  state.lastSeen = 15_100;
  expect(awaitingPong(state)).toBe(false);
  expect(heartbeatStep(state, 30_000)).toBe("idle");
  expect(heartbeatStep(state, 30_100)).toBe("ping");
});

test("a throttled tick long after an answered ping pings instead of timing out", () => {
  // Hidden browser tab: the timer fired once a minute; the pong came right after the last ping.
  const state = { ...newHeartbeat(0), ready: true, lastPing: 60_000, lastSeen: 60_050 };
  expect(heartbeatStep(state, 120_000)).toBe("ping");
});
