// Service worker for Hummingbird apps. Bundled separately by build.ts into dist/sw.js, with three values injected:
//   __CACHE_NAME__    cache name for this build, e.g. "hummingbird-controller-sharon-b01"
//   __CACHE_PREFIX__  prefix shared by every build of this app, used to delete old caches
//   __PRECACHE__      [{ url, revision }] for every emitted file except sw.js, version.json and source maps
//
// Strategy:
//   install    precache everything (fetched with cache: "reload"). Does not skip waiting by itself.
//   message    SKIP_WAITING (sent by the page only when idle) activates the new worker.
//   activate   delete caches of older builds, then claim open pages.
//   /sw.js, /version.json   network only, never cached.
//   navigations             network first, falling back to the cached /index.html (SPA shell).
//   /assets/*, precached    cache first; misses are fetched and stored.
//   other same-origin GETs  network.
//   notificationclick       focus an open window of the app, or open it.

declare const __CACHE_NAME__: string;
declare const __CACHE_PREFIX__: string;
declare const __PRECACHE__: Array<{ url: string; revision: string }>;

const scope = self as unknown as ServiceWorkerGlobalScope;
const CACHE = __CACHE_NAME__;
const PREFIX = __CACHE_PREFIX__;
const PRECACHE = __PRECACHE__;
const PRECACHED = new Set(PRECACHE.map((entry) => entry.url));
const NETWORK_ONLY = new Set(["/sw.js", "/version.json"]);
const SHELL_URL = "/index.html";

const cacheFirst = async (request: Request): Promise<Response> => {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request.url, response.clone());
  return response;
};

const networkFirst = async (request: Request): Promise<Response> => {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    const isHtml = (response.headers.get("content-type") ?? "").includes("text/html");
    if (response.ok && isHtml) await cache.put(SHELL_URL, response.clone());
    return response;
  } catch {
    const shell = await cache.match(SHELL_URL);
    if (shell) return shell;
    return Response.error();
  }
};

scope.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        PRECACHE.map(async (entry) => {
          const response = await fetch(entry.url, { cache: "reload" });
          if (!response.ok) throw new Error(`precache ${entry.url} failed: ${response.status}`);
          await cache.put(entry.url, response);
        }),
      );
    })(),
  );
});

scope.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
      }
      await scope.clients.claim();
    })(),
  );
});

scope.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") void scope.skipWaiting();
});

scope.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== scope.location.origin) return;

  if (NETWORK_ONLY.has(url.pathname)) {
    event.respondWith(fetch(request, { cache: "no-store" }));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }
  if (url.pathname.startsWith("/assets/") || PRECACHED.has(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});

// A notification the app showed (enddev: photo requests and tasks): bring the app to the front, or open it.
scope.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await scope.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).origin === scope.location.origin);
      if (open) {
        await open.focus();
        return;
      }
      await scope.clients.openWindow("/");
    })(),
  );
});
