import { Elysia } from "urn-development-pack";
import { isRecord } from "@misc/guards";
import { channels } from "@model/channel.m";
import { createRoom, indexView, parseRoomName } from "@model/index-room.m";
import { parseHubDescription } from "@model/hub-name.m";

// Index channels (docs/INDEX.md): GET lists the listed rooms, POST creates one. The index key in the path is the only
// credential, shared by masters and slaves alike. The apps run on other origins, so every reply allows any origin.
const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "Content-Type",
};

const MAX_BODY_BYTES = 4096;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json", "cache-control": "no-store" },
  });

const unauthorized = () => reply(401, { error: "Unauthorized" });
const badRequest = (message: string) => reply(400, { error: message });

const getIndex = (key: string, request: Request) => {
  const index = channels.byIndexKey(key);
  if (!index) return unauthorized();
  // A browser opening the link (e.g. a phone camera scanning its QR code) gets a hint instead of JSON.
  if (request.headers.get("accept")?.includes("text/html")) {
    return new Response("Open this link in the Hummingbird Master or Slave app (scan it or paste it there).\n", {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" },
    });
  }
  return reply(200, { kind: "index", ...indexView(index) });
};

const postRoom = async (key: string, request: Request) => {
  const index = channels.byIndexKey(key);
  if (!index) return unauthorized();
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return reply(413, { error: "Body too large" });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return badRequest("Invalid JSON");
  }
  if (!isRecord(body)) return badRequest("Invalid body");
  if (body.kind !== "hub" && body.kind !== "direct") return badRequest('kind must be "hub" or "direct"');
  // Group rooms are named; a single channel has none (its slave's profile stands in), so a name sent for one is ignored.
  const name = body.kind === "hub" ? parseRoomName(body.name) : "";
  if (name === null) return badRequest("Name must be 1–64 characters");
  if (body.private !== undefined && typeof body.private !== "boolean") return badRequest("private must be a boolean");
  // Optional, group rooms only (a single channel shows its slave's profile instead); same rules as on the dashboard.
  const description = body.description === undefined ? "" : parseHubDescription(body.description);
  if (description === null) return badRequest("Description must be at most 500 characters");
  if (description !== "" && body.kind !== "hub") return badRequest("Only group rooms have a description");
  // The index may have been deleted while the body arrived.
  if (!channels.get(index.id)) return unauthorized();
  return reply(201, createRoom(index, name, body.kind, body.private !== true, description));
};

export const indexHttp = new Elysia()
  .get("/index/:key", ({ params, request }) => getIndex(params.key, request))
  .post("/index/:key/rooms", ({ params, request }) => postRoom(params.key, request), { parse: "none" })
  .options("/index/*", () => new Response(null, { status: 204, headers: corsHeaders }));
