import { ballotSeqOf } from "./ballot-seq";

// Punishment votes (server docs/HUB.md "Punishment vote"): pure frame parsing and state. No DOM, no React.
// Masters pick one slave each; the slave with the most votes is punished (ties are decided at random by the server).

// Same limits as the server (hub-punish-vote.m.ts).
export const MIN_PUNISH_VOTE_SECONDS = 1;
export const MAX_PUNISH_VOTE_SECONDS = 3600;

export interface PunishVote {
  id: string;
  /** Controller id of the master who started it. */
  by: string;
  seconds: number;
  /** Bridge ids on the ballot. */
  candidates: string[];
  /** Votes per candidate bridge id. */
  counts: Record<string, number>;
  /** Controller ids that have voted. */
  voted: string[];
  createdAt: number;
  deadline: number;
  /** A single channel's yes/no vote on its one slave ("yes" ballots are her count in `counts`). */
  single: boolean;
  /** "No" ballots of a yes/no vote. */
  against: number;
}

export interface PunishVerdict {
  vote: string;
  /** The punished bridge, or null when nobody got a vote (or every candidate left). */
  bridge: string | null;
  seconds: number;
  counts: Record<string, number>;
  /** True when the winner was drawn at random among tied candidates. */
  tie: boolean;
  /** A yes/no vote: `bridge` null means the masters spared the slave. */
  single: boolean;
}

export type PunishVoteEvent =
  | { type: "vote"; vote: PunishVote }
  | { type: "verdict"; verdict: PunishVerdict }
  /** This master's ballots as the server counted them: vote id → bridge id, or true (punish) / false (spare). */
  | { type: "ballots"; punish: Record<string, string | boolean>; seq: number | null }
  /** A refused ballot frame (lib/ballot-seq.ts): its optimistic pick is void. */
  | { type: "refused"; seq: number }
  /** A new welcome or a closed socket: forget everything (a running vote is resent after the welcome). */
  | { type: "reset" };

export interface PunishVoteModel {
  vote: PunishVote | null;
  /** This master's pick in the current vote: set optimistically when picking, then from the server's `ballots` frame
   * (only this master's own ballot is reported to it). In a yes/no vote, the slave's id means "punish" and "" means
   * "spare". */
  mine: string | null;
  /** The pick in the server's last `ballots` snapshot. */
  confirmed: string | null;
  /** A pick sent but not answered yet, with its `ballot` number; shown instead of `confirmed`. */
  pending: { seq: number; mine: string } | null;
}

const withMine = (model: PunishVoteModel, confirmed: string | null, pending: PunishVoteModel["pending"]): PunishVoteModel => ({
  ...model, confirmed, pending, mine: pending ? pending.mine : confirmed,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const strings = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : null;
const counts = (value: unknown): Record<string, number> | null => {
  if (!isRecord(value)) return null;
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(value)) {
    const number = finite(count);
    if (number === null) return null;
    result[key] = number;
  }
  return result;
};

const parseVote = (value: unknown): PunishVote | null => {
  if (!isRecord(value)) return null;
  const { id, by } = value;
  const seconds = finite(value.seconds);
  const candidates = strings(value.candidates);
  const tally = counts(value.counts);
  const voted = strings(value.voted);
  const createdAt = finite(value.createdAt);
  const deadline = finite(value.deadline);
  if (typeof id !== "string" || typeof by !== "string" || seconds === null || candidates === null || tally === null) return null;
  if (voted === null || createdAt === null || deadline === null) return null;
  const single = value.single === true;
  const against = finite(value.against) ?? 0;
  return { id, by, seconds, candidates, counts: tally, voted, createdAt, deadline, single, against };
};

// Parses one controller-socket frame. Unrelated or malformed frames return null.
export const parsePunishVoteFrame = (frame: Record<string, unknown>): PunishVoteEvent | null => {
  switch (frame.type) {
    case "punish.vote": {
      const vote = parseVote(frame.vote);
      return vote ? { type: "vote", vote } : null;
    }
    case "punish.verdict": {
      const seconds = finite(frame.seconds);
      const tally = counts(frame.counts);
      const bridge = frame.bridge === null ? null : typeof frame.bridge === "string" ? frame.bridge : undefined;
      if (typeof frame.vote !== "string" || seconds === null || tally === null || bridge === undefined) return null;
      return { type: "verdict", verdict: { vote: frame.vote, bridge, seconds, counts: tally, tie: frame.tie === true, single: frame.single === true } };
    }
    case "ballots": {
      // Older servers send no ballots; a malformed field is ignored like an unknown frame.
      const punish = frame.punish;
      if (!isRecord(punish)) return null;
      if (!Object.values(punish).every((value) => typeof value === "string" || typeof value === "boolean")) return null;
      return { type: "ballots", punish: punish as Record<string, string | boolean>, seq: ballotSeqOf(frame) };
    }
    case "error": {
      const seq = ballotSeqOf(frame);
      return seq === null ? null : { type: "refused", seq };
    }
    case "hub":
    case "direct":
    case "closed":
      return { type: "reset" };
    default:
      return null;
  }
};

export const emptyPunishVote = (): PunishVoteModel => ({ vote: null, mine: null, confirmed: null, pending: null });

// A pick for a candidate that left is void on the server too.
const valid = (vote: PunishVote, mine: string | null) =>
  mine !== null && (vote.candidates.includes(mine) || (vote.single && mine === ""));

export const reducePunishVote = (model: PunishVoteModel, event: PunishVoteEvent): PunishVoteModel => {
  switch (event.type) {
    case "vote": {
      if (model.vote?.id !== event.vote.id) return { ...emptyPunishVote(), vote: event.vote };
      const confirmed = valid(event.vote, model.confirmed) ? model.confirmed : null;
      const pending = model.pending && valid(event.vote, model.pending.mine) ? model.pending : null;
      return withMine({ ...model, vote: event.vote }, confirmed, pending);
    }
    case "verdict":
      return model.vote?.id === event.verdict.vote ? emptyPunishVote() : model;
    case "reset":
      return emptyPunishVote();
    case "ballots": {
      if (!model.vote) return model;
      const ballot = event.punish[model.vote.id];
      const confirmed = ballot === undefined ? null
        : typeof ballot === "string" ? ballot
        : ballot ? (model.vote.candidates[0] ?? null) : "";
      // A pick sent after the frame this snapshot answers is still in flight.
      const seq = event.seq;
      const pending = model.pending && (seq === null || model.pending.seq > seq) ? model.pending : null;
      return withMine(model, confirmed, pending);
    }
    case "refused":
      return model.pending?.seq === event.seq ? withMine(model, model.confirmed, null) : model;
  }
};

/** Records this master's pick (optimistically, before the server echoes the tally). */
export const pickPunishCandidate = (model: PunishVoteModel, bridge: string, seq = 0): PunishVoteModel =>
  model.vote && model.vote.candidates.includes(bridge) ? withMine(model, model.confirmed, { seq, mine: bridge }) : model;

/** Records this master's yes/no ballot in a single channel's vote (optimistically). */
export const decidePunish = (model: PunishVoteModel, approve: boolean, seq = 0): PunishVoteModel => {
  if (!model.vote?.single) return model;
  const mine = approve ? model.vote.candidates[0] : "";
  return mine === undefined ? model : withMine(model, model.confirmed, { seq, mine });
};

/** Whole seconds, within the server's limits; anything else is null. */
export const parsePunishSeconds = (text: string): number | null => {
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return value >= MIN_PUNISH_VOTE_SECONDS && value <= MAX_PUNISH_VOTE_SECONDS ? value : null;
};
