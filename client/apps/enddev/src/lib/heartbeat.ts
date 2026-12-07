// Device link liveness. After 15 s without any message the Slave sends `ping`; if nothing arrives within 20 s of that
// ping (35 s of silence), the socket is treated as dead (half-open after a Wi-Fi switch) and reopened.
// Before the welcome, a link that is not ready within 35 s of opening is also reopened.
//
// Only an unanswered ping counts, so a throttled timer in a hidden browser tab does not cause false timeouts.

export const TICK_MS = 5_000;
export const PING_AFTER_MS = 15_000;
export const PONG_WITHIN_MS = 20_000;
export const HANDSHAKE_WITHIN_MS = 35_000;

export type HeartbeatState = {
  /** When the socket was created. */
  openedAt: number;
  /** Last message received. */
  lastSeen: number;
  /** Last ping sent, or null. */
  lastPing: number | null;
  /** The welcome arrived (pings are only valid after it). */
  ready: boolean;
};

export type HeartbeatStep = "idle" | "ping" | "timeout";

export const newHeartbeat = (now: number): HeartbeatState => ({ openedAt: now, lastSeen: now, lastPing: null, ready: false });

// A ping is outstanding when nothing arrived since it was sent.
export const awaitingPong = (state: HeartbeatState): boolean => state.lastPing !== null && state.lastSeen <= state.lastPing;

export const heartbeatStep = (state: HeartbeatState, now: number): HeartbeatStep => {
  if (!state.ready) return now - state.openedAt >= HANDSHAKE_WITHIN_MS ? "timeout" : "idle";
  if (awaitingPong(state)) return now - state.lastPing! >= PONG_WITHIN_MS ? "timeout" : "idle";
  return now - state.lastSeen >= PING_AFTER_MS ? "ping" : "idle";
};
