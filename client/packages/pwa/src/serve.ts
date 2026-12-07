import { realpath, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";

// Static dev server for a built app directory. Binds 127.0.0.1 only.
//   - /assets/* and any path with a file extension: 404 when missing (no SPA fallback).
//   - Other paths: the file if it exists, otherwise index.html (SPA fallback).
//   - /sw.js and /version.json: never cached. index.html: no-cache.
//   - Undecodable paths, NUL bytes and traversal: 400. Symlinks that resolve outside dir: 404.

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

const text = (body: string, status: number): Response =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

// Returns the decoded pathname, or null when it is undecodable or contains NUL.
const decodePath = (pathname: string): string | null => {
  if (pathname.includes("\0")) return null;
  try {
    const decoded = decodeURIComponent(pathname);
    return decoded.includes("\0") ? null : decoded;
  } catch {
    return null;
  }
};

const isInside = (root: string, candidate: string): boolean => candidate === root || candidate.startsWith(root + sep);

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

// Updater markers are never cached. Everything else revalidates, which keeps dev rebuilds visible on reload.
const cacheControlFor = (pathname: string): string =>
  pathname === "/sw.js" || pathname === "/version.json" ? "no-store" : "no-cache";

const fileResponse = (path: string, pathname: string, method: string): Response => {
  const headers = new Headers({
    "Content-Type": MIME[extname(path)] ?? "application/octet-stream",
    "Cache-Control": cacheControlFor(pathname),
  });
  const file = Bun.file(path);
  if (method === "HEAD") return new Response(null, { headers });
  return new Response(file, { headers });
};

// Serves `dir` on 127.0.0.1:`port`. Returns the Bun server.
export const serveDev = (options: { dir: string; port: number }): ReturnType<typeof Bun.serve> => {
  const root = resolve(options.dir);
  const indexPath = join(root, "index.html");

  const handle = async (req: Request): Promise<Response> => {
    if (req.method !== "GET" && req.method !== "HEAD") return text("method not allowed", 405);

    const pathname = decodePath(new URL(req.url).pathname);
    if (pathname === null) return text("bad request", 400);

    const candidate = normalize(join(root, pathname));
    if (!isInside(root, candidate)) return text("bad request", 400);

    // Resolve symlinks before serving so a link cannot point outside dist/.
    let resolved: string | null = null;
    if (await isFile(candidate)) {
      try {
        resolved = await realpath(candidate);
      } catch {
        resolved = null;
      }
    }
    if (resolved !== null) {
      const realRoot = await realpath(root);
      if (!isInside(realRoot, resolved)) return text("not found", 404);
      return fileResponse(resolved, pathname, req.method);
    }

    if (pathname === "/" || extname(pathname) === "") {
      if (!(await isFile(indexPath))) return text("app is building, retry shortly", 503);
      return fileResponse(indexPath, "/index.html", req.method);
    }
    return text("not found", 404);
  };

  return Bun.serve({
    hostname: "127.0.0.1",
    port: options.port,
    fetch: (req) =>
      handle(req).catch(() => text("not found", 404)),
  });
};
