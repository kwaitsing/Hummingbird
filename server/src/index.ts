import { Elysia, urnLogger } from "urn-development-pack";
import { env } from "@misc/env";
import { UnauthorizedError } from "@misc/auth";
import { api } from "@controller/api.c";
import { websockets } from "@controller/ws.c";
import { hubHttp } from "@controller/hub.c";
import { indexHttp } from "@controller/index.c";
import { pairRedirect } from "@controller/pair.c";
import { version } from "@misc/version";

// closeOnBackpressureLimit: past the send buffer limit Bun would otherwise drop frames silently, leaving that client out
// of sync for good; closed, it reconnects and gets the full state again with its welcome.
const app = new Elysia({
  websocket: { maxPayloadLength: 64 * 1024, idleTimeout: 120, backpressureLimit: 4 * 1024 * 1024, closeOnBackpressureLimit: true },
})
  .onAfterHandle(({ responseValue, set }) => {
    if (responseValue instanceof Response) return responseValue;
    if (set.status && Number(set.status) >= 400) return responseValue;
    if (!set.status) set.status = 200;
    return { data: responseValue };
  })
  // A browser opening a pairing link (no WebSocket upgrade) is sent to the matching app. Before routing and logging.
  .onRequest(({ request }) => pairRedirect(request))
  // urnLogger hooks only apply to routes registered after them, so the device/controller routes stay unlogged.
  // Their keys are secrets and urnLogger logs the raw path.
  .use(websockets)
  // Hub HTTP routes carry keys in the path, so they are registered before urnLogger, like the WebSocket routes.
  .use(hubHttp)
  // Index channel routes (/index/<key>) carry the index key in the path too.
  .use(indexHttp)
  // urnLogger logs the raw path of every request it sees, so paths no route claims are answered here first.
  // Otherwise a malformed variant such as /%64evice/<key>/x would be logged with its key.
  .all("/*", ({ set }) => {
    set.status = 404;
    return { error: "Not found" };
  })
  .use(urnLogger({})())
  // Must follow urnLogger: a handler that returns a response stops the hooks after it, so an earlier onError would hide errors from the logger.
  .onError(({ error, set, code }) => {
    if (error instanceof UnauthorizedError) {
      set.status = 401;
      return { error: "Unauthorized" };
    }
    if (code === "VALIDATION" || code === "PARSE") {
      set.status = code === "VALIDATION" ? 422 : 400;
      return { error: code === "VALIDATION" ? "invalid body" : "invalid request" };
    }
    if (code === "NOT_FOUND") {
      set.status = 404;
      return { error: "Not found" };
    }

    const errorStatus = (error as { status?: unknown }).status;
    const status = typeof errorStatus === "number" ? errorStatus : (set.status ?? 500);
    set.status = status;
    if (typeof error === "object" && error !== null) return { error };
    return { error: String(error) };
  })
  // Apps on other origins read the server version here (docs/CONTRACTS.md). Simple GET, so no preflight route is needed.
  .get("/healthz", ({ set }) => {
    set.headers["Access-Control-Allow-Origin"] = "*";
    return { ok: true, version };
  })
  .use(api)
  .listen({ hostname: env.HOST, port: env.PORT });

console.log(`Hummingbird ${version} running at ${app.server?.hostname}:${app.server?.port}`);
