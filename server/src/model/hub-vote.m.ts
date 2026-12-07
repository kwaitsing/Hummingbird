import { readyControllers, type Room } from "@model/hub.m";

// How a ballot is decided. "majority": rejected only if reject votes outnumber approve votes (a tie or no votes
// approves); used by task proposals. "veto": a single reject vote rejects (no votes approves); used by photo
// requests and task proof reviews. Lock votes use only the counts and apply their own rule.
export type VoteRule = "majority" | "veto";

export const tallyVotes = (votes: ReadonlyMap<string, boolean>, rule: VoteRule = "majority") => {
  let approve = 0;
  let reject = 0;
  for (const vote of votes.values()) {
    if (vote) approve++;
    else reject++;
  }
  const rejected = rule === "veto" ? reject > 0 : reject > approve;
  return { approve, reject, result: rejected ? "rejected" as const : "approved" as const };
};

// True once every listed voter has a ballot (of any kind: yes/no, or seconds for lock extensions).
export const everyoneVoted = (votes: ReadonlyMap<string, unknown>, voters: Iterable<string>) => {
  for (const voter of voters) if (!votes.has(voter)) return false;
  return true;
};

// Ids of the masters that count for early resolution: the ready controllers of the room right now.
export const masterIds = (roomState: Room | undefined): string[] => (roomState ? readyControllers(roomState).map(controller => controller.id) : []);

// Early resolution of hub votes, checked after every ballot and whenever a master disconnects:
// - every connected master has a ballot (in particular: all of them approved) → resolve now, the outcome cannot
//   change. Needs at least one connected master; with none the vote waits for its deadline.
// - veto rule: a single reject already decides the vote → resolve now as rejected.
// Lock extensions (seconds, not yes/no) use `everyoneVoted` with `masterIds` directly.
export const voteDecided = (votes: ReadonlyMap<string, boolean>, voters: readonly string[], rule: VoteRule = "majority") => {
  if (rule === "veto" && [...votes.values()].includes(false)) return true;
  return voters.length > 0 && everyoneVoted(votes, voters);
};

// Plurality ballots (punishment votes): each voter picks one candidate. Counts per candidate, zero included;
// ballots for ids that are no longer candidates are ignored.
export const tallyChoices = (choices: ReadonlyMap<string, string>, candidates: readonly string[]) => {
  const counts: Record<string, number> = Object.fromEntries(candidates.map(candidate => [candidate, 0]));
  for (const choice of choices.values()) if (choice in counts) counts[choice]! += 1;
  return counts;
};

// The candidate with the most votes. A tie is broken uniformly at random among the tied (`random` in [0, 1)).
// Null when nobody got a vote.
export const pluralityWinner = (counts: Readonly<Record<string, number>>, random: () => number = Math.random) => {
  const top = Math.max(0, ...Object.values(counts));
  if (top === 0) return { winner: null, tied: [] as string[] };
  const tied = Object.keys(counts).filter(candidate => counts[candidate] === top);
  const winner = tied[Math.min(tied.length - 1, Math.floor(random() * tied.length))]!;
  return { winner, tied };
};
