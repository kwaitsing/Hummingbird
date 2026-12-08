import { useEffect, useSyncExternalStore } from "react";

// Which votes are on screen inline right now (e.g. inside a details sheet). Floating, session-wide vote overlays skip
// these ids, so one vote never shows two ballots at once. Any vote kind may use it: claim with useShowVoteInline in the
// inline card, filter with useInlineVotes in the overlay. Ids are only compared, so different vote kinds may share it.

const counts = new Map<string, number>();
const listeners = new Set<() => void>();
let snapshot: ReadonlySet<string> = new Set();

const publish = () => {
  snapshot = new Set(counts.keys());
  for (const listener of listeners) listener();
};

export const claimVote = (id: string): (() => void) => {
  counts.set(id, (counts.get(id) ?? 0) + 1);
  publish();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (counts.get(id) ?? 1) - 1;
    if (left > 0) counts.set(id, left);
    else counts.delete(id);
    publish();
  };
};

export const inlineVotes = (): ReadonlySet<string> => snapshot;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Marks a vote as shown inline while the calling component is mounted. Null claims nothing. */
export const useShowVoteInline = (id: string | null) => {
  useEffect(() => (id === null ? undefined : claimVote(id)), [id]);
};

/** Ids of votes currently shown inline somewhere; overlays should not render these. */
export const useInlineVotes = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
