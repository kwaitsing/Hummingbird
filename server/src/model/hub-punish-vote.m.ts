import { randomBytes } from "node:crypto";
import { isInteger } from "@misc/guards";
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
  // Controller ids that have voted (not what they chose).
  voted: [...vote.choices.keys()],
  createdAt: vote.createdAt,
  deadline: vote.deadline,
});

const publish = (roomState: Room, vote: PunishVote) => {
  broadcastControllers(roomState, { type: "punish.vote", vote: punishVoteView(vote) });
};

const finish = (roomState: Room, vote: PunishVote) => {
  if (roomState.punishVote !== vote) return;
  clearTimeout(vote.timer);
  roomState.punishVote = null;
  const counts = tallyChoices(vote.choices, vote.candidates);
  const { winner, tied } = pluralityWinner(counts);
  const link = winner === null ? undefined : findBridge(roomState, winner);
  const bridge = link?.ready ? winner : null;
  broadcastControllers(roomState, {
    type: "punish.verdict",
    vote: vote.id,
    bridge,
    seconds: vote.seconds,
    counts,
    tie: bridge !== null && tied.length > 1,
  });
  if (link && bridge !== null) startPunishment(roomState, link, vote.seconds);
};

const closeIfEveryoneVoted = (roomState: Room) => {
  const vote = roomState.punishVote;
  if (!vote) return;
  const voters = readyControllers(roomState);
  if (voters.length > 0 && voters.every(controller => vote.choices.has(controller.id))) finish(roomState, vote);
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
  const candidates = parseCandidates(roomState, message.candidates);
  const now = Date.now();
  const vote: PunishVote = {
    id: newVoteId(),
    by: controller.id,
    seconds,
    candidates,
    choices: new Map(),
    createdAt: now,
    deadline: now + PUNISH_VOTE_WINDOW_MS,
  };
  roomState.punishVote = vote;
  vote.timer = setTimeout(() => finish(roomState, vote), PUNISH_VOTE_WINDOW_MS);
  publish(roomState, vote);
};

const castChoice = (roomState: Room, controller: Controller, message: Record<string, unknown>) => {
  const vote = roomState.punishVote;
  if (typeof message.vote !== "string" || typeof message.bridge !== "string") {
    throw new Error("vote and bridge must be strings");
  }
  if (!vote || vote.id !== message.vote) throw new Error("No open punishment vote");
  if (Date.now() >= vote.deadline) throw new Error("Voting has closed");
  if (!vote.candidates.includes(message.bridge)) throw new Error("Not a candidate");
  vote.choices.set(controller.id, message.bridge);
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
