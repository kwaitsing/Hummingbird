import { randomBytes } from "node:crypto";
import { isInteger } from "@misc/guards";
import { channels } from "@model/channel.m";
import {
  broadcastControllers,
  findBridge,
  readyBridges,
  readyControllers,
  send,
  type Controller,
  type PunishVote,
  type Room,
} from "@model/hub.m";
import { pluralityWinner, tallyChoices } from "@model/hub-vote.m";
import { startPunishment } from "@model/hub-punish.m";

// Punishment votes: any master starts one with a punishment length and (optionally) a list of candidate slaves; every
// master picks one slave; the slave with the most votes is punished through the normal punishment start (which also
// starts the chastity-lock extension vote). Ties are broken at random among the tied; no votes punishes nobody.
// Only masters see the vote; the slave only gets the usual `punish` frame. Wire format in docs/HUB.md.
// A single (direct) channel has one slave, so its vote is yes/no instead: each master votes to punish or spare her,
// and she is punished only if more than half of the connected masters vote yes. It closes early once that is settled.

export const PUNISH_VOTE_WINDOW_MS = 30_000;
export const MIN_PUNISH_VOTE_SECONDS = 1;
export const MAX_PUNISH_VOTE_SECONDS = 3600;

const newVoteId = () => randomBytes(8).toString("hex");

// Bridges a master can see in the gallery (name and cover set), so the only ones that can be voted for.
const announcedIds = (roomState: Room) =>
  readyBridges(roomState).filter(link => link.profileSet && link.cover).map(link => link.bridgeId);

export const punishVoteView = (vote: PunishVote) => ({
  id: vote.id,
  by: vote.by,
  seconds: vote.seconds,
  candidates: vote.candidates,
  counts: tallyChoices(vote.choices, vote.candidates),
  // Yes/no votes (single channels): the "no" ballots; the "yes" ones are the candidate's count.
  single: vote.single,
  against: againstCount(vote),
  // Controller ids that have voted (not what they chose).
  voted: [...vote.choices.keys()],
  createdAt: vote.createdAt,
  deadline: vote.deadline,
});

const againstCount = (vote: PunishVote) => [...vote.choices.values()].filter(choice => choice === "").length;

// Yes/no votes: punished when "yes" ballots are more than half of the connected masters (at least one master counts).
const singleOutcome = (roomState: Room, vote: PunishVote) => {
  const masters = Math.max(1, readyControllers(roomState).length);
  const yes = tallyChoices(vote.choices, vote.candidates)[vote.candidates[0] ?? ""] ?? 0;
  const no = againstCount(vote);
  return { yes, no, punished: yes * 2 > masters, settled: yes * 2 > masters || (masters - no) * 2 <= masters };
};

const publish = (roomState: Room, vote: PunishVote) => {
  broadcastControllers(roomState, { type: "punish.vote", vote: punishVoteView(vote) });
};

const finish = (roomState: Room, vote: PunishVote) => {
  if (roomState.punishVote !== vote) return;
  clearTimeout(vote.timer);
  roomState.punishVote = null;
  const counts = tallyChoices(vote.choices, vote.candidates);
  const { winner, tied } = vote.single
    ? { winner: singleOutcome(roomState, vote).punished ? (vote.candidates[0] ?? null) : null, tied: [] as string[] }
    : pluralityWinner(counts);
  const link = winner === null ? undefined : findBridge(roomState, winner);
  const bridge = link?.ready ? winner : null;
  broadcastControllers(roomState, {
    type: "punish.verdict",
    vote: vote.id,
    bridge,
    seconds: vote.seconds,
    counts,
    tie: bridge !== null && tied.length > 1,
    single: vote.single,
    against: againstCount(vote),
  });
  if (link && bridge !== null) startPunishment(roomState, link, vote.seconds);
};

const closeIfEveryoneVoted = (roomState: Room) => {
  const vote = roomState.punishVote;
  if (!vote) return;
  const voters = readyControllers(roomState);
  const everyone = voters.length > 0 && voters.every(controller => vote.choices.has(controller.id));
  if (everyone || (vote.single && voters.length > 0 && singleOutcome(roomState, vote).settled)) finish(roomState, vote);
};

const parseCandidates = (roomState: Room, value: unknown): string[] => {
  const announced = announcedIds(roomState);
  if (value === undefined || value === null) {
    if (announced.length === 0) throw new Error("No slaves to vote on");
    return announced;
  }
  if (!Array.isArray(value) || value.length === 0 || !value.every(item => typeof item === "string")) {
    throw new Error("candidates must be a non-empty list of slave ids");
  }
  const unique = [...new Set(value as string[])];
  if (!unique.every(id => announced.includes(id))) throw new Error("Slave not found");
  return unique;
};

const startVote = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  const seconds = message.seconds;
  if (!isInteger(seconds) || seconds < MIN_PUNISH_VOTE_SECONDS || seconds > MAX_PUNISH_VOTE_SECONDS) {
    throw new Error(`seconds must be an integer from ${MIN_PUNISH_VOTE_SECONDS} to ${MAX_PUNISH_VOTE_SECONDS}`);
  }
  if (roomState.punishVote) throw new Error("A punishment vote is already running");
  // A single channel votes on its one slave; `candidates` does not apply.
  const single = channels.get(roomState.channelId)?.kind === "direct";
  const candidates = parseCandidates(roomState, single ? undefined : message.candidates);
  const now = Date.now();
  const vote: PunishVote = {
    id: newVoteId(),
    by: controller.id,
    seconds,
    candidates,
    choices: new Map(),
    single,
    createdAt: now,
    deadline: now + PUNISH_VOTE_WINDOW_MS,
  };
  roomState.punishVote = vote;
  vote.timer = setTimeout(() => finish(roomState, vote), PUNISH_VOTE_WINDOW_MS);
  publish(roomState, vote);
};

const castChoice = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  const vote = roomState.punishVote;
  if (typeof message.vote !== "string") throw new Error("vote must be a string");
  if (!vote || vote.id !== message.vote) throw new Error("No open punishment vote");
  if (Date.now() >= vote.deadline) throw new Error("Voting has closed");
  if (vote.single) {
    // Yes/no: `approve` true punishes, false spares.
    if (typeof message.approve !== "boolean") throw new Error("approve must be a boolean");
    vote.choices.set(controller.id, message.approve ? vote.candidates[0]! : "");
  } else {
    if (typeof message.bridge !== "string") throw new Error("bridge must be a string");
    if (!vote.candidates.includes(message.bridge)) throw new Error("Not a candidate");
    vote.choices.set(controller.id, message.bridge);
  }
  publish(roomState, vote);
  closeIfEveryoneVoted(roomState);
};

// Controller frames `punish.vote.start` and `punish.vote` (hub only; the caller checks the channel kind).
// Errors are thrown as plain Errors and reported as `bad_message`.
export const punishVoteMessage = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  if (message.type === "punish.vote.start") startVote(roomState, controller, message);
  else castChoice(roomState, controller, message);
};

// A late joiner gets the running vote right after its welcome.
export const sendPunishVote = (roomState: Room, controller: Controller) => {
  if (roomState.punishVote) send(controller.socket, { type: "punish.vote", vote: punishVoteView(roomState.punishVote) });
};

// This master's ballot in the running punishment vote: vote id → chosen bridge id, or (yes/no votes) true to punish
// and false to spare. Empty when there is no vote or no ballot.
export const punishBallots = (roomState: Room, controllerId: string) => {
  const vote = roomState.punishVote;
  const choice = vote?.choices.get(controllerId);
  if (!vote || choice === undefined) return {};
  return { [vote.id]: vote.single ? choice !== "" : choice } as Record<string, string | boolean>;
};

// A master left: the vote may now be complete.
export const punishVoteControllerLeft = (roomState: Room) => closeIfEveryoneVoted(roomState);

// A candidate disconnected: it leaves the ballot, and ballots for it are discarded so those masters can choose again.
// With no candidates left the vote ends without a punishment.
export const dropPunishCandidate = (roomState: Room, bridgeId: string) => {
  const vote = roomState.punishVote;
  if (!vote || !vote.candidates.includes(bridgeId)) return;
  vote.candidates = vote.candidates.filter(candidate => candidate !== bridgeId);
  for (const [voter, choice] of vote.choices) if (choice === bridgeId) vote.choices.delete(voter);
  if (vote.candidates.length === 0) {
    finish(roomState, vote);
    return;
  }
  publish(roomState, vote);
  closeIfEveryoneVoted(roomState);
};
