// Pure lock model: types, parsing and time formatting. No DOM, no React (hooks are in lock.ts).
// Chastity lock of a hub slave, as the server reports it inside each `bridge` view (server docs/HUB.md
// "Chastity lock"). Votes on openings and extensions are part of the view; only verdicts arrive as their own frame.

export type LockState = "setup" | "locked" | "open" | "unlocked";
export type OpenReason = "cleaning" | "temporary";
export type LockVoteKind = "open" | "extend" | "unlock";

export interface HubLockVote {
  id: string;
  kind: LockVoteKind;
  reason: OpenReason | null;
  /** "slave" (opening), "master" (unlock), or "punish" (extension). */
  by: string;
  deadline: number;
  approve: number;
  reject: number;
  /** Number of extension proposals so far. */
  votes: number;
}

export interface HubLock {
  state: LockState;
  /** Unlock time (ms); null in setup (the timer starts when the code photo locks the lock). */
  until: number | null;
  /** Lock time in seconds chosen by the slave (plus its own extensions), or null while it has not chosen one. */
  duration: number | null;
  /** Whether the slave sees the countdown. Set by any master (lock.config). */
  visible: boolean;
  /** Whether the slave may ask for an early opening. Set by any master (lock.config). */
  earlyOpen: boolean;
  reason: OpenReason | null;
  vote: HubLockVote | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const STATES = new Set<unknown>(["setup", "locked", "open", "unlocked"]);
const isReason = (value: unknown): value is OpenReason => value === "cleaning" || value === "temporary";

const parseVote = (value: unknown): HubLockVote | null => {
  if (!isRecord(value) || typeof value.id !== "string" || (value.kind !== "open" && value.kind !== "extend" && value.kind !== "unlock")) return null;
  if (!finite(value.deadline)) return null;
  return {
    id: value.id,
    kind: value.kind,
    reason: isReason(value.reason) ? value.reason : null,
    by: typeof value.by === "string" ? value.by : "",
    deadline: value.deadline,
    approve: finite(value.approve) ? value.approve : 0,
    reject: finite(value.reject) ? value.reject : 0,
    votes: finite(value.votes) ? value.votes : 0,
  };
};

// Lenient: a missing or malformed lock is treated as no lock, so older servers keep working.
export const parseLock = (value: unknown): HubLock | null => {
  if (!isRecord(value) || !STATES.has(value.state)) return null;
  return {
    state: value.state as LockState,
    until: finite(value.until) ? value.until : null,
    duration: finite(value.duration) && value.duration > 0 ? value.duration : null,
    visible: value.visible === true,
    // Older servers did not send it; they always allowed open requests.
    earlyOpen: value.earlyOpen !== false,
    reason: isReason(value.reason) ? value.reason : null,
    vote: parseVote(value.vote),
  };
};

export const parseOpenRequests = (value: unknown): number => (finite(value) && value >= 0 ? Math.floor(value) : 0);

// Remaining time as "2d 03:04:05" (days only when needed).
export const formatRemaining = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(total / 86400);
  const pad = (value: number) => String(value).padStart(2, "0");
  const clock = `${pad(Math.floor((total % 86400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
};

// Compact duration such as "1d 2h", "45m" or "30s".
export const formatDuration = (seconds: number): string => {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const parts = [days && `${days}d`, hours && `${hours}h`, minutes && `${minutes}m`, rest && `${rest}s`].filter(Boolean);
  return parts.length ? parts.slice(0, 2).join(" ") : "0s";
};
