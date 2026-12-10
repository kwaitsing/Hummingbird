// Sequence numbers for ballot frames (`vote`, `lock.vote`, `punish.vote`, field `ballot`). The server echoes the number
// in the `ballots` snapshot it sends after that frame, or in the `error` refusing it. Frames are processed in order, so a
// snapshot numbered n already reflects every ballot frame up to n: optimistic ballots with a higher number are still in
// flight and stay shown on top of it, instead of flickering back to the older state. One counter for the whole app, so
// the hub and the punishment vote models can compare numbers from either.

let last = 0;

export const nextBallotSeq = (): number => ++last;

/** The `ballot` number of a server frame, or null. */
export const ballotSeqOf = (frame: Record<string, unknown>): number | null =>
  typeof frame.ballot === "number" && Number.isInteger(frame.ballot) ? frame.ballot : null;
