import { randomBytes } from "node:crypto";
import { isInteger } from "@misc/guards";
import {
  broadcastControllers,
  findBridge,
  getRoom,
  isBridgeLink,
  send,
  type Controller,
  type Link,
  type PhotoImage,
  type Room,
} from "@model/hub.m";
import {
  forgetSlaveOf,
  hashSlave,
  lockStore,
  lockVotes,
  setSlaveOf,
  SLAVE_TOKEN,
  slaveLockView,
  slaveOf,
  voteKey,
  type LockRow,
  type LockVote,
  type LockVoteKind,
  type OpenReason,
} from "@model/hub-lock-store.m";
import { publishBridge } from "@model/hub-view.m";
import { everyoneVoted, masterIds, tallyVotes, voteDecided } from "@model/hub-vote.m";

// Chastity lock logic. Storage and views are in hub-lock-store.m.ts; the wire format is in docs/HUB.md.

// Masters get this long to vote on an opening or an extension.
export const LOCK_VOTE_MS = 30_000;
// Upper bound for lock durations and extensions (10 years), so timestamps stay far inside the safe integer range.
export const MAX_LOCK_SECONDS = 10 * 365 * 24 * 3600;

const MAX_TIMER_MS = 2_147_483_647;

const lockKey = (channelId: string, slave: string) => voteKey(channelId, slave);

// Calls onDue at the deadline, however far away it is. Returns a cancel function.
const waitUntil = (deadline: number, onDue: () => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      timer = undefined;
      onDue();
      return;
    }
    timer = setTimeout(arm, Math.min(remaining, MAX_TIMER_MS));
  };
  arm();
  return () => clearTimeout(timer);
};

// --- Publishing ---------------------------------------------------------------------------------------------------

const linksOfSlave = (roomState: Room, slave: string) =>
  [...roomState.links.values()].filter(link => link.ready && slaveOf(link) === slave);

const lockFrame = (channelId: string, slave: string) => ({
  type: "lock",
  lock: slaveLockView(lockStore.get(channelId, slave)),
  openRequests: lockStore.marks(channelId, slave),
});

// Pushes the lock state to the slave and its bridge view to every controller.
const publishLock = (channelId: string, slave: string) => {
  const roomState = getRoom(channelId);
  if (!roomState) return;
  for (const link of linksOfSlave(roomState, slave)) {
    send(link.socket, lockFrame(channelId, slave));
    publishBridge(roomState, link);
  }
};

const sendToSlave = (channelId: string, slave: string, message: unknown) => {
  const roomState = getRoom(channelId);
  if (!roomState) return;
  for (const link of linksOfSlave(roomState, slave)) send(link.socket, message);
};

// --- Timers -------------------------------------------------------------------------------------------------------

const expiryTimers = new Map<string, () => void>();

const cancelExpiry = (channelId: string, slave: string) => {
  const key = lockKey(channelId, slave);
  expiryTimers.get(key)?.();
  expiryTimers.delete(key);
};

const cancelVote = (channelId: string, slave: string) => {
  const key = voteKey(channelId, slave);
  const vote = lockVotes.get(key);
  if (!vote) return;
  clearTimeout(vote.timer);
  lockVotes.delete(key);
};

// End the lock session, retaining only the code photo for the slave to retrieve.
const unlock = (row: LockRow) => {
  row.state = "unlocked";
  row.until = null;
  row.duration = null;
  row.reason = null;
  row.visible = false;
  row.earlyOpen = true;
  cancelExpiry(row.channelId, row.slave);
  cancelVote(row.channelId, row.slave);
  lockStore.save(row);
  lockStore.clearMarks(row.channelId, row.slave);
};

const expire = (channelId: string, slave: string) => {
  expiryTimers.delete(lockKey(channelId, slave));
  const row = lockStore.get(channelId, slave);
  if (!row || (row.state !== "locked" && row.state !== "open") || row.until === null || row.until > Date.now()) return;
  unlock(row);
  sendToSlave(channelId, slave, { type: "lock.unlocked", reason: "timer" });
  publishLock(channelId, slave);
};

// (Re)arms the unlock timer of a lock after any change to its state or end time.
const schedule = (row: LockRow) => {
  cancelExpiry(row.channelId, row.slave);
  if ((row.state !== "locked" && row.state !== "open") || row.until === null) return;
  const { channelId, slave } = row;
  expiryTimers.set(lockKey(channelId, slave), waitUntil(row.until, () => expire(channelId, slave)));
};

// Locks that were running when the server stopped resume their timers (and unlock at once if they are overdue).
for (const row of lockStore.timed()) schedule(row);

// --- Votes --------------------------------------------------------------------------------------------------------

// Median of the proposed extensions, rounded to whole seconds. No proposals means no extension.
export const medianSeconds = (values: number[]) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};

// Opening needs a strict majority of approvals: unlike photos and tasks, a tie or no votes keeps the lock closed.
export const openApproved = (approvals: ReadonlyMap<string, boolean>) => {
  const { approve, reject } = tallyVotes(approvals);
  return { approve, reject, approved: approve > reject };
};

const finishVote = (vote: LockVote) => {
  const key = voteKey(vote.channelId, vote.slave);
  if (lockVotes.get(key) !== vote) return;
  lockVotes.delete(key);
  // It may resolve before its deadline (closeLockVoteIfDecided).
  clearTimeout(vote.timer);
  vote.timer = undefined;
  const row = lockStore.get(vote.channelId, vote.slave);
  const roomState = getRoom(vote.channelId);

  if (vote.kind !== "extend") {
    const tally = openApproved(vote.approvals);
    const eligible = row?.state === "locked" || (vote.kind === "unlock" && row?.state === "open");
    const result = tally.approved && eligible ? "approved" : "rejected";
    if (row && result === "approved") {
      if (vote.kind === "unlock") {
        unlock(row);
      } else {
        row.state = "open";
        row.reason = vote.reason;
        lockStore.save(row);
        schedule(row);
      }
    }
    if (roomState) {
      broadcastControllers(roomState, {
        type: "lock.verdict",
        vote: vote.id,
        bridge: vote.bridgeId,
        kind: vote.kind,
        reason: vote.reason,
        result,
        approve: tally.approve,
        reject: tally.reject,
      });
    }
    sendToSlave(vote.channelId, vote.slave, { type: "lock.verdict", kind: vote.kind, reason: vote.reason, result });
    if (vote.kind === "unlock" && result === "approved") {
      sendToSlave(vote.channelId, vote.slave, { type: "lock.unlocked", reason: "vote" });
    }
  } else {
    const proposed = medianSeconds([...vote.extensions.values()]);
    const applies = row !== null && (row.state === "locked" || row.state === "open") && row.until !== null;
    const seconds = applies ? proposed : 0;
    if (row && applies && seconds > 0) {
      row.until = (row.until as number) + seconds * 1000;
      lockStore.save(row);
      schedule(row);
    }
    if (roomState) {
      broadcastControllers(roomState, {
        type: "lock.verdict",
        vote: vote.id,
        bridge: vote.bridgeId,
        kind: "extend",
        result: seconds > 0 ? "approved" : "rejected",
        seconds,
        votes: vote.extensions.size,
      });
    }
    // The slave learns the extension only when it may see the countdown.
    sendToSlave(vote.channelId, vote.slave, {
      type: "lock.verdict",
      kind: "extend",
      result: seconds > 0 ? "approved" : "rejected",
      ...(row?.visible ? { seconds } : {}),
    });
  }
  publishLock(vote.channelId, vote.slave);
};

const startVote = (
  channelId: string,
  slave: string,
  bridgeId: string,
  kind: LockVoteKind,
  reason: OpenReason | null,
  by: LockVote["by"],
) => {
  const vote: LockVote = {
    id: randomBytes(8).toString("hex"),
    channelId,
    slave,
    bridgeId,
    kind,
    reason,
    by,
    deadline: Date.now() + LOCK_VOTE_MS,
    approvals: new Map(),
    extensions: new Map(),
  };
  lockVotes.set(voteKey(channelId, slave), vote);
  vote.timer = setTimeout(() => finishVote(vote), LOCK_VOTE_MS);
  publishLock(channelId, slave);
  return vote;
};

const hasVote = (channelId: string, slave: string) => lockVotes.has(voteKey(channelId, slave));

// --- Bridge side --------------------------------------------------------------------------------------------------

const bridgeError = (link: Link, ref: string, code: string, message: string) => {
  send(link.socket, { type: "error", code, message, ref });
};

// Called at hello. A hub bridge that sends a valid `slave` token gets lock support, and the current lock state is
// sent right after the welcome. Another open link of the same slave is closed as replaced, so a lock has one owner.
export const rememberSlave = (roomState: Room, link: Link, token: unknown) => {
  if (!isBridgeLink(link) || typeof token !== "string" || !SLAVE_TOKEN.test(token)) return;
  const slave = hashSlave(token);
  for (const other of roomState.links.values()) {
    if (other === link || slaveOf(other) !== slave) continue;
    forgetSlaveOf(other);
    other.socket.close(4000, "replaced");
  }
  setSlaveOf(link, slave);
};

// Sends the lock state to a bridge that just finished its handshake.
export const greetSlave = (roomState: Room, link: Link) => {
  const slave = slaveOf(link);
  if (slave) send(link.socket, lockFrame(roomState.channelId, slave));
};

const requireSlave = (link: Link, ref: string) => {
  if (!isBridgeLink(link)) {
    bridgeError(link, ref, "unsupported", "Locks need a hub channel");
    return null;
  }
  const slave = slaveOf(link);
  if (!slave) bridgeError(link, ref, "unsupported", "Locks need a slave token in hello");
  return slave;
};

const isReason = (value: unknown): value is OpenReason => value === "cleaning" || value === "temporary";

const isSeconds = (value: unknown, min: number): value is number =>
  isInteger(value) && value >= min && value <= MAX_LOCK_SECONDS;

const LOCK_BRIDGE_TYPES = new Set(["lock.add", "lock.remove", "lock.open", "lock.settings"]);

// lock.settings: the slave chooses the lock time. `duration` (seconds) is chosen in setup and may change freely until
// the lock locks; the timer starts at the code photo. Once locked or open, `extend` (seconds) only moves the end time
// later, never earlier. Countdown visibility and early-open permission belong to the masters (lock.config), so the
// slave may not send them. Returns an error message, or null when the settings were applied.
const applySettings = (row: LockRow, message: Record<string, unknown>): string | null => {
  const { duration, extend } = message;
  if (message.visible !== undefined || message.earlyOpen !== undefined) return "Only masters can change this setting";
  if (duration === undefined && extend === undefined) return "Nothing to change";
  if (duration !== undefined) {
    if (!isSeconds(duration, 1)) return `duration must be an integer from 1 to ${MAX_LOCK_SECONDS}`;
    if (row.state !== "setup") return "The duration can only be chosen before the lock locks; extend it instead";
  }
  let until = row.until;
  if (extend !== undefined) {
    if (!isSeconds(extend, 1)) return `extend must be an integer from 1 to ${MAX_LOCK_SECONDS}`;
    if (row.state !== "locked" && row.state !== "open") return "Only a running lock can be extended";
    const now = Date.now();
    // A lock without an end time (from before slaves chose the duration) gets one counted from now.
    until = (until ?? now) + extend * 1000;
    if (until - now > MAX_LOCK_SECONDS * 1000) return `The lock cannot end more than ${MAX_LOCK_SECONDS} seconds from now`;
  }
  if (duration !== undefined) row.duration = duration as number;
  if (extend !== undefined) {
    row.until = until;
    row.duration = (row.duration ?? 0) + (extend as number);
  }
  return null;
};

// Bridge → server lock frames: lock.add, lock.remove, lock.open, lock.settings. Returns false for other types.
export const lockBridgeMessage = (roomState: Room, link: Link, message: Record<string, unknown>) => {
  const type = message.type;
  if (typeof type !== "string" || !LOCK_BRIDGE_TYPES.has(type)) return false;
  const slave = requireSlave(link, type);
  if (!slave) return true;
  const channelId = roomState.channelId;
  const row = lockStore.get(channelId, slave);

  if (type === "lock.add") {
    if (row) {
      bridgeError(link, type, "bad_message", "A lock is already set up");
      return true;
    }
    lockStore.save({
      channelId,
      slave,
      state: "setup",
      until: null,
      duration: null,
      visible: false,
      earlyOpen: true,
      reason: null,
      photo: null,
      photoType: null,
      photoVersion: 0,
      createdAt: Date.now(),
    });
  } else if (type === "lock.remove") {
    if (!row) return true;
    if (row.state !== "setup" && row.state !== "unlocked") {
      bridgeError(link, type, "bad_message", "The lock can only be removed once it is unlocked");
      return true;
    }
    cancelVote(channelId, slave);
    cancelExpiry(channelId, slave);
    lockStore.remove(channelId, slave);
  } else if (type === "lock.settings") {
    if (!row) {
      bridgeError(link, type, "bad_message", "No lock is set up");
      return true;
    }
    const error = applySettings(row, message);
    if (error) {
      bridgeError(link, type, "bad_message", error);
      return true;
    }
    lockStore.save(row);
    schedule(row);
  } else {
    const reason = message.reason ?? "temporary";
    if (!isReason(reason)) {
      bridgeError(link, type, "bad_message", "reason must be cleaning or temporary");
      return true;
    }
    if (row?.state !== "locked") {
      bridgeError(link, type, "bad_message", "The lock is not locked");
      return true;
    }
    if (!row.earlyOpen) {
      bridgeError(link, type, "bad_message", "The masters do not allow early opening requests");
      return true;
    }
    if (hasVote(channelId, slave)) {
      bridgeError(link, type, "bad_message", "A lock vote is already running");
      return true;
    }
    // Count every request in this lock session, whatever the verdict.
    lockStore.addMark(channelId, slave);
    startVote(channelId, slave, link.bridgeId as string, "open", reason, "slave");
    return true;
  }
  publishLock(channelId, slave);
  return true;
};

export type LockPhotoResult = "uploaded" | "conflict" | "no_duration" | "unknown";

// The password photo. Accepted while setting up (it locks the lock and starts the timer, so the slave must have chosen
// a duration) or while open (re-locking with a new code; the running timer is kept).
export const uploadLockPhoto = (roomState: Room, link: Link, image: PhotoImage): LockPhotoResult => {
  const slave = slaveOf(link);
  if (!slave) return "unknown";
  const row = lockStore.get(roomState.channelId, slave);
  if (!row) return "unknown";
  if (row.state !== "setup" && row.state !== "open") return "conflict";
  if (row.state === "setup") {
    if (row.duration === null) return "no_duration";
    row.until = Date.now() + row.duration * 1000;
  }
  row.photo = image.bytes;
  row.photoType = image.type;
  row.photoVersion += 1;
  row.state = "locked";
  row.reason = null;
  lockStore.save(row);
  schedule(row);
  publishLock(roomState.channelId, slave);
  return "uploaded";
};

// The slave may fetch its password photo only while the lock is open or unlocked.
export const slaveLockPhoto = (roomState: Room, link: Link): PhotoImage | "hidden" | null => {
  const slave = slaveOf(link);
  const row = slave ? lockStore.get(roomState.channelId, slave) : null;
  if (!row?.photo || !row.photoType) return null;
  if (row.state !== "open" && row.state !== "unlocked") return "hidden";
  return { bytes: row.photo, type: row.photoType };
};

// --- Punishment hook ----------------------------------------------------------------------------------------------

// Called when a punishment starts (not when a running one is extended). A slave wearing a lock with a set end time
// gets an extension vote among the masters.
export const lockPunished = (roomState: Room, link: Link) => {
  const slave = slaveOf(link);
  if (!slave || !isBridgeLink(link)) return;
  const row = lockStore.get(roomState.channelId, slave);
  if (!row || (row.state !== "locked" && row.state !== "open") || row.until === null) return;
  if (hasVote(roomState.channelId, slave)) return;
  startVote(roomState.channelId, slave, link.bridgeId, "extend", null, "punish");
};

// --- Controller side ----------------------------------------------------------------------------------------------

// lock.config: any single master (no vote) sets whether the slave sees the countdown (`visible`) and whether it may
// ask for an early opening (`earlyOpen`). Applied at once and pushed live. A running opening vote is not affected.
const configureLock = (roomState: Room, message: Record<string, unknown>) => {
  if (typeof message.bridge !== "string") throw new Error("bridge must be a string");
  const { visible, earlyOpen } = message;
  if (visible === undefined && earlyOpen === undefined) throw new Error("Nothing to change");
  if (visible !== undefined && typeof visible !== "boolean") throw new Error("visible must be a boolean");
  if (earlyOpen !== undefined && typeof earlyOpen !== "boolean") throw new Error("earlyOpen must be a boolean");
  const link = findBridge(roomState, message.bridge);
  if (!link) throw new Error("Slave not found");
  const slave = slaveOf(link);
  const row = slave ? lockStore.get(roomState.channelId, slave) : null;
  if (!slave || !row) throw new Error("No lock is set up");
  if (typeof visible === "boolean") row.visible = visible;
  if (typeof earlyOpen === "boolean") row.earlyOpen = earlyOpen;
  lockStore.save(row);
  publishLock(roomState.channelId, slave);
};

// Masters can propose a full unlock, vote, and configure the lock.
// Errors are thrown as Error and reported by the caller with code bad_message.
export const lockControllerMessage = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  if (message.type === "lock.unlock") {
    if (typeof message.bridge !== "string") throw new Error("bridge must be a string");
    const link = findBridge(roomState, message.bridge);
    const slave = link ? slaveOf(link) : null;
    const row = slave ? lockStore.get(roomState.channelId, slave) : null;
    if (!slave || !row || (row.state !== "locked" && row.state !== "open")) throw new Error("No active lock");
    if (hasVote(roomState.channelId, slave)) throw new Error("A lock vote is already running");
    startVote(roomState.channelId, slave, message.bridge, "unlock", null, "master");
    return;
  }
  if (message.type === "lock.config") {
    configureLock(roomState, message);
    return;
  }
  if (message.type !== "lock.vote") throw new Error("Unknown message type");
  if (typeof message.vote !== "string") throw new Error("vote must be a string");
  const channelId = roomState.channelId;
  const vote = [...lockVotes.values()].find(candidate => candidate.id === message.vote && candidate.channelId === channelId);
  if (!vote) throw new Error("No open lock vote with that id");
  if (Date.now() >= vote.deadline) throw new Error("Voting has closed");
  if (vote.kind !== "extend") {
    if (typeof message.approve !== "boolean") throw new Error("approve must be a boolean");
    vote.approvals.set(controller.id, message.approve);
  } else {
    if (!isSeconds(message.seconds, 0)) throw new Error(`seconds must be an integer from 0 to ${MAX_LOCK_SECONDS}`);
    vote.extensions.set(controller.id, message.seconds);
  }
  publishLock(channelId, vote.slave);
  closeLockVoteIfDecided(roomState, vote);
};

// Resolves a lock vote before its deadline once every connected master has a ballot: an opening vote when all voted
// (e.g. all approved; the strict-majority rule still decides the result), an extension vote when all proposed.
const closeLockVoteIfDecided = (roomState: Room, vote: LockVote) => {
  const voters = masterIds(roomState);
  const decided = vote.kind !== "extend"
    ? voteDecided(vote.approvals, voters)
    : voters.length > 0 && everyoneVoted(vote.extensions, voters);
  if (decided) finishVote(vote);
};

// A master disconnected: the remaining ones may all have voted now.
export const recheckLockVotes = (roomState: Room) => {
  for (const vote of [...lockVotes.values()]) {
    if (vote.channelId === roomState.channelId) closeLockVoteIfDecided(roomState, vote);
  }
};

// This master's ballots on the channel's running lock votes: vote id → approve (opening/unlock) or seconds (extension).
export const lockBallots = (roomState: Room, controllerId: string) => {
  const ballots: Record<string, boolean | number> = {};
  for (const vote of lockVotes.values()) {
    if (vote.channelId !== roomState.channelId) continue;
    const ballot = vote.kind === "extend" ? vote.extensions.get(controllerId) : vote.approvals.get(controllerId);
    if (ballot !== undefined) ballots[vote.id] = ballot;
  }
  return ballots;
};

// Channel deleted: stop its timers and votes and forget its locks and marks.
export const deleteChannelLocks = (channelId: string) => {
  for (const [key, vote] of lockVotes) {
    if (vote.channelId !== channelId) continue;
    clearTimeout(vote.timer);
    lockVotes.delete(key);
  }
  for (const [key, cancel] of expiryTimers) {
    if (!key.startsWith(`${channelId}\n`)) continue;
    cancel();
    expiryTimers.delete(key);
  }
  lockStore.removeChannel(channelId);
};
