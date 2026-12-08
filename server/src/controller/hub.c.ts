import { Elysia } from "urn-development-pack";
import { channels, type Channel } from "@model/channel.m";
import { getRoom, findBridge, isBridgeLink, type BridgeLink, type Link, type Room } from "@model/hub.m";
import { clearBridgeCover, setBridgeCover } from "@model/hub-bridge.m";
import { ImageUploadError, readImage } from "@model/hub-image.m";
import { answerable, photoImage, uploadPhoto, type AnswerState } from "@model/hub-photo.m";
import { slaveLockPhoto, uploadLockPhoto } from "@model/hub-lock.m";
import { ownTaskPhoto, proofState, submitProof, taskPhoto, type ProofState } from "@model/hub-task.m";
import { privateLink } from "@model/bridge-access.m";
import { channelNameFor } from "@model/hub-view.m";

// Slave routes require both the device key (a hub's join key) and the owning link's private HTTP ID. They serve hubs
// and single (direct) channels alike: a single channel is a hub limited to one slave.
// Master routes use the controller key and public IDs. No cookies are involved.
const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,PUT,DELETE,OPTIONS",
  "access-control-allow-headers": "Content-Type",
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "content-type": "application/json" } });

const unauthorized = () => reply(401, { error: "Unauthorized" });
const notFound = (message = "Not found") => reply(404, { error: message });

const imageReply = (bytes: Uint8Array<ArrayBuffer>, type: string) =>
  new Response(bytes, { status: 200, headers: { ...corsHeaders, "content-type": type, "cache-control": "no-store" } });

const preflight = () => new Response(null, { status: 204, headers: corsHeaders });

// Bridge routes use the device key: a hub's join key, or a single channel's device key.
const joinChannel = (joinKey: string): Channel | null => {
  const channel = channels.byDeviceKey(joinKey);
  return channel?.kind === "hub" || channel?.kind === "direct" ? channel : null;
};

// Controller image GETs use the controller key of a hub or single channel.
const controllerChannel = (controllerKey: string): Channel | null => {
  const channel = channels.byControllerKey(controllerKey);
  return channel?.kind === "hub" || channel?.kind === "direct" ? channel : null;
};

const bridgeIn = (channel: Channel, bridgeId: string): { roomState: Room; link: BridgeLink } | null => {
  const roomState = getRoom(channel.id);
  const link = roomState ? findBridge(roomState, bridgeId) : undefined;
  return roomState && link ? { roomState, link } : null;
};

// Any slave link (hub bridge or direct slave) by its private HTTP ID.
const privateLinkIn = (channel: Channel, id: string): { roomState: Room; link: Link } | null => {
  const roomState = getRoom(channel.id);
  const link = roomState ? privateLink(roomState, id) : undefined;
  return roomState && link ? { roomState, link } : null;
};

// A hub bridge by its private HTTP ID.
const privateBridgeIn = (channel: Channel, id: string): { roomState: Room; link: BridgeLink } | null => {
  const found = privateLinkIn(channel, id);
  return found && isBridgeLink(found.link) ? { roomState: found.roomState, link: found.link } : null;
};

const imageFailure = (error: unknown) => {
  if (error instanceof ImageUploadError) return reply(error.status, { error: error.message });
  throw error;
};

// The bridge can leave while a body is still arriving, so the link is looked up again after reading.
const putCover = async (joinKey: string, bridgeId: string, request: Request) => {
  const channel = joinChannel(joinKey);
  if (!channel) return unauthorized();
  if (!privateLinkIn(channel, bridgeId)) return notFound("Slave not found");
  try {
    const image = await readImage(request);
    const found = privateLinkIn(channel, bridgeId);
    if (!found) return notFound("Slave not found");
    setBridgeCover(found.roomState, found.link, { bytes: image.bytes, type: image.contentType });
    return reply(200, { ok: true });
  } catch (error) {
    return imageFailure(error);
  }
};

const deleteCover = (joinKey: string, bridgeId: string) => {
  const channel = joinChannel(joinKey);
  if (!channel) return unauthorized();
  const found = privateLinkIn(channel, bridgeId);
  if (!found) return notFound("Slave not found");
  clearBridgeCover(found.roomState, found.link);
  return reply(200, { ok: true });
};

// 409 means the request existed but its deadline has passed; anything else is 404.
const refusedPhoto = (state: AnswerState) =>
  state === "late" ? reply(409, { error: "Photo deadline has passed" }) : notFound("Photo request not found");

const answerNow = (channel: Channel, bridgeId: string, requestId: string): AnswerState => {
  const found = privateBridgeIn(channel, bridgeId);
  return found ? answerable(found.roomState, found.link, requestId).state : "unknown";
};

const putPhoto = async (joinKey: string, bridgeId: string, requestId: string, request: Request) => {
  const channel = joinChannel(joinKey);
  if (!channel) return unauthorized();
  const before = answerNow(channel, bridgeId, requestId);
  if (before !== "waiting") return refusedPhoto(before);
  try {
    const image = await readImage(request);
    const found = privateBridgeIn(channel, bridgeId);
    if (!found) return notFound("Slave not found");
    const result = uploadPhoto(found.roomState, found.link, requestId, { bytes: image.bytes, type: image.contentType });
    return result === "uploaded" ? reply(200, { ok: true }) : refusedPhoto(result);
  } catch (error) {
    return imageFailure(error);
  }
};

const getCover = (controllerKey: string, bridgeId: string) => {
  const channel = controllerChannel(controllerKey);
  if (!channel) return unauthorized();
  const cover = bridgeIn(channel, bridgeId)?.link.cover;
  return cover ? imageReply(cover.bytes, cover.type) : notFound();
};

const getPhoto = (controllerKey: string, requestId: string) => {
  const channel = controllerChannel(controllerKey);
  if (!channel) return unauthorized();
  const roomState = getRoom(channel.id);
  const image = roomState ? photoImage(roomState, requestId) : null;
  return image ? imageReply(image.bytes, image.type) : notFound();
};

// Chastity lock password photo. Accepted while the lock is being set up (with a duration chosen) or is open (re-lock);
// 409 otherwise.
const putLockPhoto = async (joinKey: string, bridgeId: string, request: Request) => {
  const channel = joinChannel(joinKey);
  if (!channel) return unauthorized();
  if (!privateBridgeIn(channel, bridgeId)) return notFound("Slave not found");
  try {
    const image = await readImage(request);
    const found = privateBridgeIn(channel, bridgeId);
    if (!found) return notFound("Slave not found");
    const result = uploadLockPhoto(found.roomState, found.link, { bytes: image.bytes, type: image.contentType });
    if (result === "uploaded") return reply(200, { ok: true });
    if (result === "conflict") return reply(409, { error: "The lock is not waiting for a photo" });
    if (result === "no_duration") return reply(409, { error: "Choose the lock duration first" });
    return notFound("No lock");
  } catch (error) {
    return imageFailure(error);
  }
};

// The slave sees its password photo only while the lock is open or unlocked; otherwise 403.
const getSlaveLockPhoto = (joinKey: string, bridgeId: string) => {
  const channel = joinChannel(joinKey);
  if (!channel) return unauthorized();
  const found = privateBridgeIn(channel, bridgeId);
  if (!found) return notFound("Slave not found");
  const image = slaveLockPhoto(found.roomState, found.link);
  if (image === "hidden") return reply(403, { error: "The lock is closed" });
  return image ? imageReply(image.bytes, image.type) : notFound();
};

// Task proof photo: uploading it is the only way to finish a task, and starts the masters' review. 409 when a proof
// was already sent, 404 when it is not a task delivered to this bridge (unknown, still voting, or dropped).
const refusedProof = (state: ProofState) =>
  state === "sent" ? reply(409, { error: "Proof photo already sent" }) : notFound("Task not found");

const putTaskPhoto = async (joinKey: string, bridgeId: string, taskId: string, request: Request) => {
  const channel = joinChannel(joinKey);
  if (!channel) return unauthorized();
  const before = privateBridgeIn(channel, bridgeId);
  if (!before) return notFound("Slave not found");
  const state = proofState(before.roomState, before.link, taskId);
  if (state !== "open") return refusedProof(state);
  try {
    const image = await readImage(request);
    const found = privateBridgeIn(channel, bridgeId);
    if (!found) return notFound("Slave not found");
    const result = submitProof(found.roomState, found.link, taskId, { bytes: image.bytes, type: image.contentType });
    return result === "submitted" ? reply(200, { ok: true }) : refusedProof(result);
  } catch (error) {
    return imageFailure(error);
  }
};

const getSlaveTaskPhoto = (joinKey: string, bridgeId: string, taskId: string) => {
  const channel = joinChannel(joinKey);
  if (!channel) return unauthorized();
  const found = privateBridgeIn(channel, bridgeId);
  if (!found) return notFound("Slave not found");
  const image = ownTaskPhoto(found.roomState, found.link, taskId);
  return image ? imageReply(image.bytes, image.type) : notFound();
};

const getMasterTaskPhoto = (controllerKey: string, taskId: string) => {
  const channel = controllerChannel(controllerKey);
  if (!channel) return unauthorized();
  const roomState = getRoom(channel.id);
  const image = roomState ? taskPhoto(roomState, taskId) : null;
  return image ? imageReply(image.bytes, image.type) : notFound();
};

// Display name for a saved server in the Master app, and the channel kind: a hub's dashboard name, or a single
// channel's slave's profile name ("" while none). The controller key is the credential, as for the controller socket.
const getControlInfo = (controllerKey: string) => {
  const channel = channels.byControllerKey(controllerKey);
  if (!channel) return unauthorized();
  return new Response(JSON.stringify({ name: channelNameFor(channel), kind: channel.kind }), {
    status: 200,
    headers: { ...corsHeaders, "content-type": "application/json", "cache-control": "no-store" },
  });
};

export const hubHttp = new Elysia()
  .get("/control/:controllerKey/info", ({ params }) => getControlInfo(params.controllerKey))
  .put(
    "/bridge/:joinKey/:bridgeId/task/:taskId",
    ({ params, request }) => putTaskPhoto(params.joinKey, params.bridgeId, params.taskId, request),
    { parse: "none" },
  )
  .get("/bridge/:joinKey/:bridgeId/task/:taskId", ({ params }) => getSlaveTaskPhoto(params.joinKey, params.bridgeId, params.taskId))
  .get("/control/:controllerKey/task/:taskId", ({ params }) => getMasterTaskPhoto(params.controllerKey, params.taskId))
  .put("/bridge/:joinKey/:bridgeId/lock", ({ params, request }) => putLockPhoto(params.joinKey, params.bridgeId, request), {
    parse: "none",
  })
  .get("/bridge/:joinKey/:bridgeId/lock", ({ params }) => getSlaveLockPhoto(params.joinKey, params.bridgeId))
  .options("/bridge/*", preflight)
  .options("/control/*", preflight)
  .put("/bridge/:joinKey/:bridgeId/cover", ({ params, request }) => putCover(params.joinKey, params.bridgeId, request), {
    parse: "none",
  })
  .delete("/bridge/:joinKey/:bridgeId/cover", ({ params }) => deleteCover(params.joinKey, params.bridgeId))
  .put(
    "/bridge/:joinKey/:bridgeId/photo/:requestId",
    ({ params, request }) => putPhoto(params.joinKey, params.bridgeId, params.requestId, request),
    { parse: "none" },
  )
  .get("/control/:controllerKey/cover/:bridgeId", ({ params }) => getCover(params.controllerKey, params.bridgeId))
  .get("/control/:controllerKey/photo/:requestId", ({ params }) => getPhoto(params.controllerKey, params.requestId));
