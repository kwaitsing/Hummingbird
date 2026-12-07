import { rm } from "node:fs/promises";
import { watch } from "node:fs";
import { join } from "node:path";
import tailwind from "bun-plugin-tailwind";

const root = import.meta.dir;
const srcDir = join(root, "src");
const outDir = join(root, "dist");
const packagePath = join(root, "package.json");

const codenamePattern = /^[a-z][a-z0-9-]*$/;

// Same rules as server/src/misc/version.ts. Re-read on every build so `bun run bump` takes effect in watch mode.
// Throws on a bad package.json, which fails the build.
const readWebVersion = async (): Promise<string> => {
  const pkg = (await Bun.file(packagePath).json()) as { codename?: unknown; build?: unknown };
  if (typeof pkg.codename !== "string" || !codenamePattern.test(pkg.codename)) {
    throw new Error(`Invalid package.json "codename": must match ${codenamePattern} (got ${JSON.stringify(pkg.codename)})`);
  }
  if (typeof pkg.build !== "number" || !Number.isInteger(pkg.build) || pkg.build < 1) {
    throw new Error(`Invalid package.json "build": must be a positive integer (got ${JSON.stringify(pkg.build)})`);
  }
  return `${pkg.codename}@b${String(pkg.build).padStart(2, "0")}`;
};

// `wipe` clears the output directory first. Only used for the initial/non-watch build, so the
// backend never sees a missing index.html while a watch-mode rebuild is in progress.
async function build(wipe: boolean): Promise<boolean> {
  const started = performance.now();
  if (wipe) await rm(outDir, { recursive: true, force: true });

  const webVersion = await readWebVersion();
  const result = await Bun.build({
    entrypoints: [join(srcDir, "index.html")],
    outdir: outDir,
    plugins: [tailwind],
    define: { __WEB_VERSION__: JSON.stringify(webVersion) },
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

  // Read by the in-page updater (src/lib/updater.ts). Served uncached; see Caddyfile and dev.ts.
  await Bun.write(join(outDir, "version.json"), `${JSON.stringify({ version: webVersion })}\n`);

  for (const output of result.outputs) {
    console.log(`  ${output.path.replace(outDir, "dist")}  ${(output.size / 1024).toFixed(1)} KiB`);
  }
  console.log(`built in ${(performance.now() - started).toFixed(0)} ms`);
  return true;
}

let wipeNext = true;

async function rebuild(): Promise<void> {
  const wipe = wipeNext;
  wipeNext = false;
  try {
    await build(wipe);
  } catch (err) {
    console.error(err);
  }
}

if (process.argv.includes("--watch")) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let queued = false;

  const run = async (): Promise<void> => {
    if (busy) {
      queued = true;
      return;
    }
    busy = true;
    await rebuild();
    busy = false;
    if (queued) {
      queued = false;
      void run();
    }
  };

  const schedule = (file: string): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      console.log(`changed: ${file}`);
      void run();
    }, 120);
  };

  await run();
  watch(srcDir, { recursive: true }, (_event, file) => schedule(file ?? "?"));
  // Watch the project root (not the file itself) so editors that replace package.json still trigger a rebuild.
  watch(root, (_event, file) => {
    if (file === "package.json") schedule(file);
  });
  console.log(`watching ${srcDir} and package.json`);
} else {
  const ok = await build(true);
  process.exit(ok ? 0 : 1);
}
