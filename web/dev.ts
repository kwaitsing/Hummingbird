// Local dev server for the dashboard, without Caddy.
// - Runs the watch-mode build (build.ts --watch) into ./dist.
// - Serves ./dist: /assets/* is 404 when missing; other paths fall back to index.html (SPA).
// - Proxies /api/* and /healthz to the backend (API_URL, default http://127.0.0.1:3000).
//
// Usage: bun run dev   (env: WEB_PORT=5173, API_URL=http://127.0.0.1:3000)

import { join, normalize, sep } from "node:path";

const port = Number(process.env.WEB_PORT ?? 5173);
const apiBase = (process.env.API_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const distDir = join(import.meta.dir, "dist");

const watcher = Bun.spawn([process.execPath, "run", "build.ts", "--watch"], {
  cwd: import.meta.dir,
  stdout: "inherit",
  stderr: "inherit",
});

function stopAndExit(): void {
  watcher.kill();
  process.exit(0);
}
process.on("SIGINT", stopAndExit);
process.on("SIGTERM", stopAndExit);

// Resolve a request path inside dist/. Returns null (→ 400) for undecodable paths, NUL bytes,
// or anything that would escape dist/.
function safePath(pathname: string): string | null {
  if (pathname.includes("\0")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const full = normalize(join(distDir, decoded));
  return full === distDir || full.startsWith(distDir + sep) ? full : null;
}

async function proxy(req: Request, url: URL): Promise<Response> {
  const headers = new Headers(req.headers);
  headers.delete("host");
  try {
    return await fetch(apiBase + url.pathname + url.search, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
      redirect: "manual",
    });
  } catch {
    return new Response("backend unreachable", { status: 502 });
  }
}

Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname.startsWith("/api/") || url.pathname === "/healthz") {
      return proxy(req, url);
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      return new Response("method not allowed", { status: 405 });
    }

    const file = safePath(url.pathname);
    if (file === null) return new Response("bad request", { status: 400 });

    try {
      if (url.pathname.startsWith("/assets/")) {
        const asset = Bun.file(file);
        return (await asset.exists()) ? new Response(asset) : new Response("not found", { status: 404 });
      }

      // Updater marker: never cached, and a missing file is 404 rather than the SPA index.
      if (url.pathname === "/version.json") {
        const marker = Bun.file(file);
        return (await marker.exists())
          ? new Response(marker, { headers: { "Cache-Control": "no-store" } })
          : new Response("not found", { status: 404 });
      }

      const exact = Bun.file(file);
      if (file !== distDir && (await exact.exists())) return new Response(exact);

      const index = Bun.file(join(distDir, "index.html"));
      if (!(await index.exists())) {
        return new Response("dashboard is building, retry shortly", { status: 503 });
      }
      return new Response(index, { headers: { "Cache-Control": "no-cache" } });
    } catch {
      // Never let a filesystem error reach Bun's dev error page (it would leak paths).
      return new Response("not found", { status: 404 });
    }
  },
});

console.log(`dashboard dev server: http://127.0.0.1:${port}  (API → ${apiBase})`);
