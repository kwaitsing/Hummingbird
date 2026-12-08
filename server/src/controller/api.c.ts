import { Elysia } from "urn-development-pack";
import { authorized, UnauthorizedError } from "@misc/auth";
import { env } from "@misc/env";
import { version } from "@misc/version";
import { channels } from "@model/channel.m";
import { findBridge, getRoom, sendOutput, singleLink, stopAll } from "@model/hub.m";
import { disconnect, kickLink } from "@model/link.m";
import { closeChannel } from "@model/index-room.m";
import { parseHubDescription } from "@model/hub-name.m";
import { publishHubName } from "@model/hub-view.m";
import { dashboardState } from "@model/state.m";
import { channelPatchBody, createChannelBody, outputBody, rotateBody } from "@schema/api.s";

// Runs before body validation, so unauthenticated requests get 401 whatever the payload.
// It throws rather than returning a response so the rejection goes through onError, where urnLogger records it.
const requireAuthorized = ({ request }: { request: Request }) => {
  if (!authorized(request)) throw new UnauthorizedError();
};

const notFound = ({ set }: { set: { status?: number | string } }) => {
  set.status = 404;
  return { error: "Not found" };
};

export const api = new Elysia({ prefix: "/api" })
  .onTransform(requireAuthorized)
  .get("/auth", () => ({ ok: true }))
  .get("/state", () => ({
    ...dashboardState.snapshot(),
    version,
    publicUrl: env.PUBLIC_URL,
    apps: { controller: env.CONTROLLER_APP_URL, enddev: env.ENDDEV_APP_URL },
  }))
  .post("/channels", ({ body }) => channels.create(body.name, body.kind ?? "direct"), { body: createChannelBody })
  .patch(
    "/channels/:id",
    ({ params, body, set }) => {
      if (body.name === undefined && body.description === undefined) {
        set.status = 400;
        return { error: "Nothing to change" };
      }
      const description = body.description === undefined ? undefined : parseHubDescription(body.description);
      if (description === null) {
        set.status = 400;
        return { error: "Description must be at most 500 characters" };
      }
      const previous = channels.get(params.id);
      const channel = previous && channels.update(params.id, { name: body.name, description });
      if (!previous || !channel) {
        set.status = 404;
        return { error: "Channel not found" };
      }
      const changed = channel.name !== previous.name || channel.description !== previous.description;
      if (channel.kind === "hub" && changed) publishHubName(channel.id, channel.name, channel.description);
      return channel;
    },
    { body: channelPatchBody },
  )
  // Any kind, temporary rooms included; deleting an index also deletes its rooms.
  .delete("/channels/:id", ({ params, set }) => {
    if (!closeChannel(params.id)) {
      set.status = 404;
      return { error: "Channel not found" };
    }
    return { ok: true };
  })
  .post(
    "/channels/:id/rotate",
    ({ params, body, set }) => {
      const channel = channels.rotate(params.id, body.which);
      if (!channel) {
        set.status = 404;
        return { error: "Channel not found" };
      }
      disconnect(params.id, body.which);
      return channel;
    },
    { body: rotateBody },
  )
  .post(
    "/channels/:id/devices/:index/output",
    ({ params, body, set }) => {
      if (!channels.get(params.id)) {
        set.status = 404;
        return { error: "Channel not found" };
      }
      try {
        const roomState = getRoom(params.id);
        if (!roomState) throw new Error("Device not found");
        sendOutput(roomState, Number(params.index), body.feature, body.output, body.value, body.duration);
      } catch (error) {
        set.status = 400;
        return { error: error instanceof Error ? error.message : String(error) };
      }
      return { ok: true };
    },
    { body: outputBody },
  )
  .delete("/channels/:id/bridges/:bridgeId", ({ params, set }) => {
    const roomState = getRoom(params.id);
    const link = roomState && findBridge(roomState, params.bridgeId);
    if (!roomState || !link) {
      set.status = 404;
      return { error: "Slave not found" };
    }
    kickLink(roomState, link);
    return { ok: true };
  })
  .get("/channels/:id/bridges/:bridgeId/cover", ({ params, set }) => {
    const roomState = getRoom(params.id);
    const link = roomState && findBridge(roomState, params.bridgeId);
    if (!link?.cover) {
      set.status = 404;
      return { error: "Cover not found" };
    }
    return new Response(link.cover.bytes, {
      headers: { "content-type": link.cover.type, "cache-control": "no-store" },
    });
  })
  // The slave cover of a direct channel.
  .get("/channels/:id/slave/cover", ({ params, set }) => {
    const roomState = getRoom(params.id);
    const cover = roomState && singleLink(roomState)?.cover;
    if (!cover) {
      set.status = 404;
      return { error: "Cover not found" };
    }
    return new Response(cover.bytes, {
      headers: { "content-type": cover.type, "cache-control": "no-store" },
    });
  })
  .post("/channels/:id/stop", ({ params, set }) => {
    if (!channels.get(params.id)) {
      set.status = 404;
      return { error: "Channel not found" };
    }
    const roomState = getRoom(params.id);
    if (roomState) stopAll(roomState);
    return { ok: true };
  })
  // Unknown /api paths: 401 without a token (guard above), 404 with one.
  .all("", notFound)
  .all("/*", notFound);
