import { defineMessages, type TFunction } from "@hummingbird/ui";
import { en, type Key } from "./en";
import { zhTW } from "./zh-TW";
import { zhSG } from "./zh-SG";
import { ja } from "./ja";
import { ru } from "./ru";
import { vi } from "./vi";
import { fr } from "./fr";
import { de } from "./de";

export const { t, useT } = defineMessages(en, { "zh-TW": zhTW, "zh-SG": zhSG, ja, ru, vi, fr, de });
export type T = TFunction<Key>;

// Label for one output of a device, e.g. "Vibrate 1". Output types are the device config's snake_case names
// (vibrate, hw_position_with_duration); unknown ones fall back to the raw name.
export const outputLabel = (tr: T, output: string, featureIndex: number): string => {
  const key = `output.${output.split("_").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join("")}`;
  return key in en ? tr(key as Key, { n: featureIndex + 1 }) : `${output} ${featureIndex + 1}`;
};

// Known server error texts relayed over the group socket. Anything else is shown as sent.
const SERVER_ERRORS: Record<string, Key> = {
  "Slave not found": "error.slaveNotFound",
  "Slave already has a pending photo request": "error.photoPending",
  "No open vote for this request": "error.noOpenVote",
  "Voting has closed": "error.votingClosed",
  "No open vote for this task": "error.votingClosed",
  "Slave has too many open tasks": "error.tooManyTasks",
  "A punishment vote is already running": "error.punishVoteRunning",
  "No open punishment vote": "error.noPunishVote",
  "No open lock vote with that id": "error.noLockVote",
  "vote must be a string": "error.invalidLockVote",
  "approve must be a boolean": "error.invalidLockVote",
  "No lock is set up": "error.noLock",
  "Nothing to change": "error.invalidLockConfig",
  "visible must be a boolean": "error.invalidLockConfig",
  "earlyOpen must be a boolean": "error.invalidLockConfig",
  "bridge must be a string": "error.invalidLockConfig",
  "Not a candidate": "error.notCandidate",
  "No slaves to vote on": "error.noSlavesToVote",
  "Invalid message": "error.invalidMessage",
  "Invalid JSON": "error.invalidMessage",
};
export const serverError = (message: string, tr: T = t): string => {
  const key = SERVER_ERRORS[message];
  return key ? tr(key) : message;
};
