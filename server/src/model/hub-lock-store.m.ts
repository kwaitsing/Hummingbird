import { createHash } from "node:crypto";
import { db } from "@model/channel.m";
import type { Link, TimerHandle } from "@model/hub.m";
import { tallyVotes } from "@model/hub-vote.m";

// Chastity locks (docs/HUB.md, "Chastity lock"). A lock belongs to a slave identity, not to a link: the bridge sends a
// secret `slave` token in its hello, and the lock, its password photo and the open-request mark are stored in SQLite
// under (channel id, sha-256 of the token). That way they survive reconnects (new bridge ids) and server restarts.
// Lock votes are in memory only; a restart drops a running vote.

export type LockState = "setup" | "locked" | "open" | "unlocked";
export type OpenReason = "cleaning" | "temporary";
export type LockVoteKind = "open" | "extend" | "unlock";

export interface LockRow {
  channelId: string;
  slave: string;
  state: LockState;
  // Unlock time (ms). Set when the lock locks (code photo in setup) to that moment + `duration`; null in setup.
  until: number | null;
  // Lock duration in seconds chosen by the slave in setup; null until chosen. The lock cannot lock without one.
  duration: number | null;
  // Whether the slave sees `until`. Set by the masters (lock.config).
  visible: boolean;
  // Whether the slave may ask for an opening (lock.open). Set by the masters (lock.config); default true.
  earlyOpen: boolean;
  // Why the lock is open; null unless state is "open".
  reason: OpenReason | null;
  photo: Uint8Array<ArrayBuffer> | null;
  photoType: string | null;
  photoVersion: number;
  createdAt: number;
}

export interface LockVote {
  id: string;
  channelId: string;
  slave: string;
  // Bridge id of the slave's link when the vote started. The vote outlives a reconnect; the lock is found by slave.
  bridgeId: string;
  kind: LockVoteKind;
  reason: OpenReason | null;
  // "slave" (the slave asked to open) or "punish" (a punishment started an extension vote).
  by: "slave" | "punish" | "master";
  deadline: number;
  approvals: Map<string, boolean>;
  extensions: Map<string, number>;
  timer?: TimerHandle;
}

db.exec(`CREATE TABLE IF NOT EXISTS chastity_locks (
  channel_id TEXT NOT NULL, slave TEXT NOT NULL, state TEXT NOT NULL, locked_until INTEGER,
  countdown_visible INTEGER NOT NULL DEFAULT 0, open_reason TEXT, photo BLOB, photo_type TEXT,
  photo_version INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, slave)
)`);
const lockTableColumns = db.query("PRAGMA table_info(chastity_locks)").all() as { name: string }[];
if (!lockTableColumns.some(column => column.name === "duration_seconds")) {
  db.exec("ALTER TABLE chastity_locks ADD COLUMN duration_seconds INTEGER");
}
if (!lockTableColumns.some(column => column.name === "early_open")) {
  db.exec("ALTER TABLE chastity_locks ADD COLUMN early_open INTEGER NOT NULL DEFAULT 1");
}
// Temporary-open requests are counted for the current lock session, until a full unlock.
db.exec(`CREATE TABLE IF NOT EXISTS slave_marks (
  channel_id TEXT NOT NULL, slave TEXT NOT NULL, open_requests INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_id, slave)
)`);
// Temporary rooms of index channels live in memory only, so after a restart their locks and marks belong to no
// channel. Drop them at startup, before any unlock timer is re-armed.
db.exec("DELETE FROM chastity_locks WHERE channel_id NOT IN (SELECT id FROM channels)");
db.exec("DELETE FROM slave_marks WHERE channel_id NOT IN (SELECT id FROM channels)");

const lockColumns = `channel_id AS channelId, slave, state, locked_until AS until, duration_seconds AS duration,
  countdown_visible AS visible, early_open AS earlyOpen, open_reason AS reason, photo, photo_type AS photoType,
  photo_version AS photoVersion, created_at AS createdAt`;

type RawRow = Omit<LockRow, "visible" | "earlyOpen" | "photo"> & { visible: number; earlyOpen: number; photo: Uint8Array | null };

const fromRaw = (raw: RawRow | null): LockRow | null =>
  raw && {
    ...raw,
    visible: raw.visible === 1,
    earlyOpen: raw.earlyOpen !== 0,
    photo: raw.photo ? new Uint8Array(raw.photo) : null,
  };

export const SLAVE_TOKEN = /^[0-9a-f]{32}$/;

export const hashSlave = (token: string) => createHash("sha256").update(token).digest("hex");

// Slave identity of each link, set at hello. Links without one cannot use a lock.
const slaves = new WeakMap<Link, string>();

export const setSlaveOf = (link: Link, slave: string) => slaves.set(link, slave);
export const forgetSlaveOf = (link: Link) => slaves.delete(link);
export const slaveOf = (link: Link) => slaves.get(link) ?? null;

export const lockStore = {
  get: (channelId: string, slave: string) =>
    fromRaw(db.query(`SELECT ${lockColumns} FROM chastity_locks WHERE channel_id = ? AND slave = ?`).get(channelId, slave) as RawRow | null),
  // Locks whose timer can still fire.
  timed: () =>
    (db.query(`SELECT ${lockColumns} FROM chastity_locks WHERE state IN ('locked', 'open') AND locked_until IS NOT NULL`).all() as RawRow[])
      .map(raw => fromRaw(raw) as LockRow),
  save: (row: LockRow) => {
    db.query(`INSERT OR REPLACE INTO chastity_locks
      (channel_id, slave, state, locked_until, duration_seconds, countdown_visible, early_open, open_reason, photo,
       photo_type, photo_version, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      row.channelId, row.slave, row.state, row.until, row.duration, row.visible ? 1 : 0, row.earlyOpen ? 1 : 0, row.reason,
      row.photo, row.photoType, row.photoVersion, row.createdAt,
    );
  },
  remove: (channelId: string, slave: string) => {
    db.query("DELETE FROM chastity_locks WHERE channel_id = ? AND slave = ?").run(channelId, slave);
  },
  marks: (channelId: string, slave: string) =>
    (db.query("SELECT open_requests AS count FROM slave_marks WHERE channel_id = ? AND slave = ?").get(channelId, slave) as
      { count: number } | null)?.count ?? 0,
  addMark: (channelId: string, slave: string) => {
    db.query(`INSERT INTO slave_marks (channel_id, slave, open_requests) VALUES (?, ?, 1)
      ON CONFLICT (channel_id, slave) DO UPDATE SET open_requests = open_requests + 1`).run(channelId, slave);
  },
  clearMarks: (channelId: string, slave: string) => {
    db.query("DELETE FROM slave_marks WHERE channel_id = ? AND slave = ?").run(channelId, slave);
  },
  removeChannel: (channelId: string) => {
    db.query("DELETE FROM chastity_locks WHERE channel_id = ?").run(channelId);
    db.query("DELETE FROM slave_marks WHERE channel_id = ?").run(channelId);
  },
};

// The running vote of each slave, keyed by `${channelId}\n${slave}`. A slave has at most one at a time.
export const lockVotes = new Map<string, LockVote>();
export const voteKey = (channelId: string, slave: string) => `${channelId}\n${slave}`;

const voteView = (vote: LockVote) => {
  const { approve, reject } = tallyVotes(vote.approvals);
  return {
    id: vote.id,
    kind: vote.kind,
    reason: vote.reason,
    by: vote.by,
    deadline: vote.deadline,
    approve,
    reject,
    votes: vote.extensions.size,
  };
};

// What controllers see. Masters see the unlock time, but never the password photo.
export const masterLockView = (row: LockRow | null) => {
  if (!row) return null;
  const vote = lockVotes.get(voteKey(row.channelId, row.slave));
  return {
    state: row.state,
    until: row.until,
    duration: row.duration,
    visible: row.visible,
    earlyOpen: row.earlyOpen,
    reason: row.reason,
    vote: vote ? voteView(vote) : null,
  };
};

// What the slave sees. `until` is withheld while the masters hide the countdown (extensions from punishments stay
// unknown until they show it), and the photo can only be fetched while the lock is open or unlocked.
export const slaveLockView = (row: LockRow | null) => {
  if (!row) return null;
  const vote = lockVotes.get(voteKey(row.channelId, row.slave));
  return {
    state: row.state,
    until: row.visible ? row.until : null,
    duration: row.duration,
    visible: row.visible,
    earlyOpen: row.earlyOpen,
    reason: row.reason,
    photo: row.photo !== null && (row.state === "open" || row.state === "unlocked"),
    photoVersion: row.photoVersion,
    // Only the slave's own open requests are reported; extension votes stay hidden.
    request: vote && vote.kind === "open" ? { deadline: vote.deadline, reason: vote.reason } : null,
  };
};

// Fields added to the controller `bridge` view. A link without a slave identity has no lock and no mark.
export const bridgeLockFields = (channelId: string, link: Link) => {
  const slave = slaveOf(link);
  if (!slave) return { lock: null, openRequests: 0 };
  return {
    lock: masterLockView(lockStore.get(channelId, slave)),
    openRequests: lockStore.marks(channelId, slave),
  };
};
