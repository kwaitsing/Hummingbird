import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { watch, type FSWatcher } from "node:fs";
import { dirname, join, relative, basename } from "node:path";
import tailwind from "bun-plugin-tailwind";
import { ICON_FILES, buildManifest } from "./manifest";
import { readAppVersion, type AppVersion } from "./version";
import type { AppBuildOptions, PrecacheEntry } from "./types";

const SW_SOURCE = join(import.meta.dir, "sw.ts");
const WATCH_DEBOUNCE_MS = 120;
const NEVER_PRECACHE = new Set(["sw.js", "version.json"]);

interface BuildState {
  // Files written by the previous build, so watch rebuilds can delete stale hashed assets.
  previous: Set<string>;
}

const sanitize = (value: string): string => value.replace(/[^a-z0-9-]+/g, "-");

const hashFile = async (path: string): Promise<string> => {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(await readFile(path));
  return hasher.digest("hex").slice(0, 16);
};

// Every regular file under `dir`, as POSIX-style paths relative to `dir`.
const listFiles = async (dir: string): Promise<string[]> => {
  const names = await readdir(dir, { recursive: true });
  const files: string[] = [];
  for (const name of names) {
    if ((await stat(join(dir, name))).isFile()) files.push(name.split("\\").join("/"));
  }
  return files.sort();
};

const requireIcons = async (publicDir: string): Promise<void> => {
  for (const icon of Object.values(ICON_FILES)) {
    if (!(await Bun.file(join(publicDir, icon)).exists())) {
      throw new Error(`Missing icon: public/${icon}`);
    }
  }
};

// Copies public/ into dist/ (top level and nested paths alike).
const copyPublic = async (publicDir: string, dist: string): Promise<void> => {
  for (const file of await listFiles(publicDir)) {
    const target = join(dist, file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(publicDir, file), target);
  }
};

const validateExtraPrecache = (entries: AppBuildOptions["extraPrecache"] = []): void => {
  for (const entry of entries) {
    if (!entry.to.startsWith("/") || entry.to.includes("..")) {
      throw new Error(`extraPrecache.to must be an absolute URL path without "..": ${entry.to}`);
    }
  }
};

// Shared by the controller and enddev builds; both call buildApp from their build.ts.
const runBuild = async (options: AppBuildOptions, state: BuildState, wipe: boolean): Promise<boolean> => {
  const started = performance.now();
  const appDir = options.appDir;
  const dist = join(appDir, "dist");
  try {
    if (wipe) await rm(dist, { recursive: true, force: true });
    validateExtraPrecache(options.extraPrecache);
    const appVersion: AppVersion = await readAppVersion(appDir);
    const publicDir = join(appDir, "public");
    await requireIcons(publicDir);

    const result = await Bun.build({
      entrypoints: [join(appDir, "src", "index.html")],
      outdir: dist,
      plugins: [tailwind],
      define: { __APP_VERSION__: JSON.stringify(appVersion.version) },
      minify: true,
      sourcemap: "linked",
      target: "browser",
      publicPath: "/",
      naming: {
        entry: "[name].[ext]",
        chunk: "assets/[name]-[hash].[ext]",
        asset: "assets/[name]-[hash].[ext]",
      },
    });
    if (!result.success) {
      for (const log of result.logs) console.error(log);
      console.error("build failed");
      return false;
    }

    await injectHeadLinks(join(dist, "index.html"));
    await copyPublic(publicDir, dist);
    for (const extra of options.extraPrecache ?? []) {
      const target = join(dist, extra.to);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(appDir, extra.from), target);
    }

    await writeFile(join(dist, "version.json"), `${JSON.stringify({ version: appVersion.version })}\n`);
    await writeFile(
      join(dist, "manifest.webmanifest"),
      `${JSON.stringify(
        buildManifest({
          name: options.name,
          shortName: options.shortName,
          description: options.description,
          id: options.id,
          lang: options.lang,
          themeColor: options.themeColor,
          backgroundColor: options.backgroundColor,
        }),
        null,
        2,
      )}\n`,
    );

    const files = await listFiles(dist);
    for (const stale of state.previous) {
      if (!files.includes(stale)) await rm(join(dist, stale), { force: true });
    }
    state.previous = new Set(files);

    const swSource = options.watch
      ? noopServiceWorker(cachePrefix(appDir))
      : await buildServiceWorker(appDir, dist, files, appVersion);
    await writeFile(join(dist, "sw.js"), swSource);

    for (const file of [...files, "sw.js"]) {
      const size = (await stat(join(dist, file))).size;
      console.log(`  dist/${file}  ${(size / 1024).toFixed(1)} KiB`);
    }
    console.log(
      `${options.watch ? "dev" : "built"} ${appVersion.version} in ${(performance.now() - started).toFixed(0)} ms`,
    );
    return true;
  } catch (err) {
    // Bun.build throws an AggregateError whose members hold the real messages.
    if (err instanceof AggregateError) for (const inner of err.errors) console.error(inner);
    console.error(err instanceof Error ? err.message : err);
    return false;
  }
};

// Adds the favicon, manifest and Apple touch icon links. Absolute public/ paths cannot be listed in the
// source HTML, because the Bun HTML bundler tries to resolve them as modules.
const injectHeadLinks = async (indexPath: string): Promise<void> => {
  const html = await readFile(indexPath, "utf8");
  if (!html.includes("</head>")) throw new Error("index.html has no </head>");
  const links = [
    `<link rel="icon" type="image/svg+xml" href="/${ICON_FILES.svg}" />`,
    '<link rel="manifest" href="/manifest.webmanifest" />',
    `<link rel="apple-touch-icon" href="/${ICON_FILES.png192}" />`,
  ].join("\n    ");
  await writeFile(indexPath, html.replace("</head>", `    ${links}\n  </head>`));
};

const cachePrefix = (appDir: string): string => `hummingbird-${sanitize(basename(appDir))}-`;

// Dev builds emit a worker that removes itself and its caches, so a stale production worker cannot serve old files.
const noopServiceWorker = (prefix: string): string => `const PREFIX = ${JSON.stringify(prefix)};
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith(PREFIX)) await caches.delete(key);
  }
  await self.registration.unregister();
})()));
`;

const precacheable = (file: string): boolean => !NEVER_PRECACHE.has(file) && !file.endsWith(".map");

const buildServiceWorker = async (
  appDir: string,
  dist: string,
  files: string[],
  appVersion: AppVersion,
): Promise<string> => {
  const prefix = cachePrefix(appDir);
  const precache: PrecacheEntry[] = await Promise.all(
    files.filter(precacheable).map(async (file) => ({
      url: `/${file}`,
      revision: await hashFile(join(dist, file)),
    })),
  );
  const result = await Bun.build({
    entrypoints: [SW_SOURCE],
    target: "browser",
    minify: true,
    define: {
      __CACHE_NAME__: JSON.stringify(`${prefix}${sanitize(appVersion.version)}`),
      __CACHE_PREFIX__: JSON.stringify(prefix),
      __PRECACHE__: JSON.stringify(precache),
    },
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error("service worker build failed");
  }
  const output = result.outputs[0];
  if (!output) throw new Error("service worker build produced no output");
  return output.text();
};

// Coalesces bursts of file events into one rebuild, and never runs two builds at once.
const startWatching = (options: AppBuildOptions, state: BuildState): FSWatcher[] => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let queued = false;

  const run = async (): Promise<void> => {
    if (busy) {
      queued = true;
      return;
    }
    busy = true;
    await runBuild(options, state, false);
    busy = false;
    if (queued) {
      queued = false;
      void run();
    }
  };

  const schedule = (file: string): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      console.log(`changed: ${relative(options.appDir, file) || file}`);
      void run();
    }, WATCH_DEBOUNCE_MS);
  };

  const watchers: FSWatcher[] = [
    watch(join(options.appDir, "src"), { recursive: true }, (_event, file) => schedule(file ?? "src")),
    // The app root, not package.json itself, so editors that replace the file still trigger a rebuild.
    watch(options.appDir, (_event, file) => {
      if (file === "package.json") schedule(file);
    }),
  ];
  const publicDir = join(options.appDir, "public");
  void stat(publicDir).then(() => {
    watchers.push(watch(publicDir, { recursive: true }, (_event, file) => schedule(file ?? "public")));
  }, () => undefined);
  return watchers;
};

// Builds one app into <appDir>/dist. Resolves true on success.
// In watch mode it builds once, keeps watching, and resolves after the first build (dev/no-op worker).
export const buildApp = async (options: AppBuildOptions): Promise<boolean> => {
  const state: BuildState = { previous: new Set() };
  const ok = await runBuild(options, state, true);
  if (options.watch) {
    startWatching(options, state);
    console.log(`watching ${join(options.appDir, "src")}, public/ and package.json`);
  }
  return ok;
};
