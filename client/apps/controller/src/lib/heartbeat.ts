// Controller socket liveness. A socket can stay "open" long after the network is gone (Wi-Fi to mobile switch, NAT
// timeout, phone asleep): sends vanish and nothing arrives. The Master pings every PING_EVERY_MS; when a ping gets no
// answer (no message at all) within PONG_WITHIN_MS, the socket is treated as dead and replaced.
// Only an unanswered ping counts, so throttled timers in a background tab do not cause false timeouts. Before the
// welcome, a socket that is not ready within HANDSHAKE_WITHIN_MS of opening is replaced too.

export const TICK_MS = 2_500;
export const PING_EVERY_MS = 10_000;
export const PONG_WITHIN_MS = 10_000;
export const HANDSHAKE_WITHIN_MS = 20_000;

export interface HeartbeatState {
  /** When the socket was created. */
  openedAt: number;
  /** Last message received. */
  lastSeen: number;
  /** Last ping sent, or null. */
  lastPing: number | null;
  /** The welcome arrived. */
  ready: boolean;
}

export type HeartbeatStep = "idle" | "ping" | "timeout";

export const newHeartbeat = (now: number): HeartbeatState => ({ openedAt: now, lastSeen: now, lastPing: null, ready: false });

/** A ping is outstanding when nothing arrived since it was sent. */
export const awaitingPong = (state: HeartbeatState): boolean => state.lastPing !== null && state.lastSeen < state.lastPing;

export const heartbeatStep = (state: HeartbeatState, now: number): HeartbeatStep => {
  if (!state.ready) return now - state.openedAt >= HANDSHAKE_WITHIN_MS ? "timeout" : "idle";
  if (awaitingPong(state)) return now - state.lastPing! >= PONG_WITHIN_MS ? "timeout" : "idle";
  // Ping on a fixed rhythm, not only when silent: a busy socket (levels streaming in) can still be dead upstream, and
  // the pong also refreshes the server clock estimate.
  return now - (state.lastPing ?? state.openedAt) >= PING_EVERY_MS ? "ping" : "idle";
};
