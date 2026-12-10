import { randomBytes } from "node:crypto";
import { env } from "@misc/env";
import { masterIds, tallyVotes, voteDecided } from "@model/hub-vote.m";
import {
  broadcastControllers,
  isBridgeLink,
  isLinkOpen,
  send,
  type BridgeLink,
  type Link,
  type PhotoImage,
  type PhotoRequest,
  type Controller,
  type Room,
} from "@model/hub.m";
import { photoPath } from "@model/hub-view.m";
import { startPunishment } from "@model/hub-punish.m";

export const VOTE_WINDOW_MS = 5000;
export const DEFAULT_PHOTO_TIMEOUT_SECONDS = 60;

// setTimeout overflows above this delay, so long waits are split into several timers.
const MAX_TIMER_MS = 2_147_483_647;

export type AnswerState = "waiting" | "late" | "unknown";

const newRequestId = () => randomBytes(8).toString("hex");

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

const cancelAnswerTimer = (request: PhotoRequest) => {
  request.cancelAnswer?.();
  request.cancelAnswer = undefined;
};

const clearRequest = (roomState: Room, request: PhotoRequest) => {
  cancelAnswerTimer(request);
  clearTimeout(request.timer);
  request.timer = undefined;
  request.image = null;
  roomState.photos.delete(request.id);
};

// After a verdict or a timeout the photo stays retrievable for a while, then it is freed.
const retainPhoto = (roomState: Room, request: PhotoRequest) => {
  request.timer = setTimeout(() => {
    request.timer = undefined;
    request.image = null;
    if (roomState.photos.get(request.id) === request) roomState.photos.delete(request.id);
  }, env.HUB_PHOTO_RETENTION_MS);
};

const finishVote = (roomState: Room, request: PhotoRequest) => {
  const { link } = request;
  // Runs once: at the deadline, or earlier when decided (closeIfDecided).
  if (link.pending !== request || !request.image) return;
  // Veto rule: one reject vote rejects the photo (and starts the punishment). Without a single approval (nobody
  // voted, or only rejects) it is rejected too, like a task's proof photo.
  const tally = tallyVotes(request.votes, "veto");
  const result = tally.approve === 0 || tally.reject > 0 ? "rejected" as const : "approved" as const;
  link.pending = null;
  clearTimeout(request.timer);
  request.timer = undefined;
  broadcastControllers(roomState, {
    type: "verdict",
    request: request.id,
    result,
    approve: tally.approve,
    reject: tally.reject,
  });
  if (link.ready) send(link.socket, { type: "verdict", request: request.id, result });
  retainPhoto(roomState, request);
  if (result === "rejected") startPunishment(roomState, link, request.seconds);
};

// Ends a request without a photo. An explicit rejection forgets the request. A timeout keeps a short-lived record,
// so a late upload gets 409 instead of 404 until the retention window ends.
const refuse = (roomState: Room, request: PhotoRequest, reason: "rejected" | "timeout") => {
  const { link } = request;
  cancelAnswerTimer(request);
  if (link.pending === request) link.pending = null;
  broadcastControllers(roomState, { type: "photo.rejected", request: request.id, reason });
  if (reason === "timeout") {
    if (link.ready) send(link.socket, { type: "photo.timeout", request: request.id });
    request.expired = true;
    retainPhoto(roomState, request);
  } else {
    roomState.photos.delete(request.id);
  }
  startPunishment(roomState, link, request.seconds);
};

const findRequest = (roomState: Room, link: Link, requestId: string) => {
  const request = roomState.photos.get(requestId);
  return request && request.link === link ? request : undefined;
};

// Whether a bridge may still answer a request: waiting, past its deadline (late), or not its to answer (unknown).
export const answerable = (roomState: Room, link: Link, requestId: string) => {
  const request = findRequest(roomState, link, requestId);
  if (!request || !isLinkOpen(roomState, link)) return { state: "unknown" as AnswerState };
  if (request.expired) return { state: "late" as AnswerState };
  if (link.pending !== request || request.image) return { state: "unknown" as AnswerState };
  // While the slave is away the wait is paused, so an upload over HTTP in the meantime is still in time.
  if (request.pausedAnswerMs === null && Date.now() >= request.answerDeadline) return { state: "late" as AnswerState };
  return { state: "waiting" as AnswerState, request };
};

// A controller asks for a photo from a bridge. The bridge may hold only one pending request at a time.
// The bridge has `timeout` seconds to upload or reject, or the request counts as a rejection.
export const requestPhoto = (
  roomState: Room,
  controller: Controller,
  bridgeId: string,
  seconds: number,
  timeout: number,
) => {
  const link = roomState.links.get(bridgeId);
  if (!link || !isBridgeLink(link) || !link.ready) throw new Error("Slave not found");
  if (link.away !== null) throw new Error("Slave is offline");
  if (link.pending) throw new Error("Slave already has a pending photo request");

  const deadline = Date.now() + timeout * 1000;
  const request: PhotoRequest = {
    id: newRequestId(),
    link,
    bridgeId,
    by: controller.id,
    seconds,
    image: null,
    votes: new Map(),
    deadline: 0,
    answerDeadline: deadline,
    expired: false,
    pausedAnswerMs: null,
  };
  link.pending = request;
  roomState.photos.set(request.id, request);
  request.cancelAnswer = waitUntil(deadline, () => refuse(roomState, request, "timeout"));
  send(link.socket, { type: "photo.request", request: request.id, deadline });
  broadcastControllers(roomState, {
    type: "photo.requested",
    request: request.id,
    bridge: bridgeId,
    by: controller.id,
    seconds,
    deadline,
  });
};

// Returns "rejected" on success. A rejection after the deadline is "late" and should be ignored.
export const rejectPhoto = (roomState: Room, link: Link, requestId: string) => {
  const answer = answerable(roomState, link, requestId);
  if (answer.state !== "waiting" || !answer.request) return answer.state;
  refuse(roomState, answer.request, "rejected");
  return "rejected" as const;
};

// Returns "uploaded" on success and opens the 5 s vote. Anything else says why the upload was refused.
export const uploadPhoto = (roomState: Room, link: BridgeLink, requestId: string, image: PhotoImage) => {
  const answer = answerable(roomState, link, requestId);
  if (answer.state !== "waiting" || !answer.request) return answer.state;
  const request = answer.request;
  cancelAnswerTimer(request);
  request.pausedAnswerMs = null;
  request.image = image;
  request.deadline = Date.now() + VOTE_WINDOW_MS;
  request.timer = setTimeout(() => finishVote(roomState, request), VOTE_WINDOW_MS);
  broadcastControllers(roomState, {
    type: "photo",
    request: requestId,
    bridge: link.bridgeId,
    url: photoPath(roomState, requestId),
    deadline: request.deadline,
  });
  return "uploaded" as const;
};

export const castVote = (roomState: Room, controller: Controller, requestId: string, approve: boolean) => {
  const request = roomState.photos.get(requestId);
  if (!request || request.link.pending !== request || !request.image) throw new Error("No open vote for this request");
  if (Date.now() >= request.deadline) throw new Error("Voting has closed");
  request.votes.set(controller.id, approve);
  const tally = tallyVotes(request.votes, "veto");
  broadcastControllers(roomState, { type: "vote", request: requestId, approve: tally.approve, reject: tally.reject });
  closeIfDecided(roomState, request);
};

// Resolves a photo vote before its deadline once decided: every connected master voted (e.g. all approved), or any
// master rejected (veto rule).
const closeIfDecided = (roomState: Room, request: PhotoRequest) => {
  if (voteDecided(request.votes, masterIds(roomState), "veto")) finishVote(roomState, request);
};

// A master disconnected: the remaining ones may all have voted now.
export const recheckPhotoVotes = (roomState: Room) => {
  for (const request of [...roomState.photos.values()]) {
    if (request.link.pending === request && request.image) closeIfDecided(roomState, request);
  }
};

// Open photo requests (still waiting for the bridge, or under vote), for a master that just connected. Replays the
// frames the others got: `photo.requested`, then `photo` and the live `vote` tally once the photo is uploaded.
export const sendOpenPhotos = (roomState: Room, controller: Controller) => {
  for (const request of roomState.photos.values()) {
    if (request.link.pending !== request || request.expired) continue;
    send(controller.socket, {
      type: "photo.requested",
      request: request.id,
      bridge: request.bridgeId,
      by: request.by,
      seconds: request.seconds,
      deadline: request.answerDeadline,
    });
    if (!request.image) continue;
    send(controller.socket, {
      type: "photo",
      request: request.id,
      bridge: request.bridgeId,
      url: photoPath(roomState, request.id),
      deadline: request.deadline,
    });
    const tally = tallyVotes(request.votes, "veto");
    send(controller.socket, { type: "vote", request: request.id, approve: tally.approve, reject: tally.reject });
  }
};

// This master's ballots on open photo votes: request id → approve.
export const photoBallots = (roomState: Room, controllerId: string) => {
  const ballots: Record<string, boolean> = {};
  for (const request of roomState.photos.values()) {
    const ballot = request.votes.get(controllerId);
    if (request.link.pending === request && request.image && ballot !== undefined) ballots[request.id] = ballot;
  }
  return ballots;
};

export const photoImage = (roomState: Room, requestId: string): PhotoImage | null =>
  roomState.photos.get(requestId)?.image ?? null;

// The slave went away: an unanswered request stops counting down until it is back. A photo under vote is the masters'
// business and keeps going.
export const pauseAnswer = (link: Link) => {
  const request = link.pending;
  if (!request || request.image || request.expired || request.pausedAnswerMs !== null) return;
  cancelAnswerTimer(request);
  request.pausedAnswerMs = Math.max(0, request.answerDeadline - Date.now());
};

// The slave is back: the wait continues with the time that was left. The slave gets the request again (its app lost it
// with the socket), and masters get the new deadline.
export const resumeAnswer = (roomState: Room, link: Link) => {
  const request = link.pending;
  if (!request || request.pausedAnswerMs === null) return;
  const deadline = Date.now() + request.pausedAnswerMs;
  request.pausedAnswerMs = null;
  request.answerDeadline = deadline;
  request.cancelAnswer = waitUntil(deadline, () => refuse(roomState, request, "timeout"));
  send(link.socket, { type: "photo.request", request: request.id, deadline });
  broadcastControllers(roomState, {
    type: "photo.requested",
    request: request.id,
    bridge: request.bridgeId,
    by: request.by,
    seconds: request.seconds,
    deadline,
  });
};

// A bridge that disconnects drops its pending request, its photo, and its answer timer.
export const dropPendingPhoto = (roomState: Room, link: Link) => {
  const request = link.pending;
  if (!request) return;
  link.pending = null;
  clearRequest(roomState, request);
};
