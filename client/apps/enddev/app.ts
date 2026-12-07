import type { AppBuildOptions } from "@hummingbird/pwa";

const engine = await Bun.build({
  entrypoints: [import.meta.dir + "/src/lib/wasm-entry.ts"],
  outdir: import.meta.dir + "/.engine",
  target: "browser",
  minify: true,
  naming: "engine.js",
});
if (!engine.success) throw new Error(engine.logs.join("\n"));

// Shared by build.ts and dev.ts. Codename and build number live in package.json.
export const appOptions: Omit<AppBuildOptions, "watch"> = {
  appDir: import.meta.dir,
  name: "Hummingbird Slave",
  shortName: "Slave",
  themeColor: "#f3edf7",
  backgroundColor: "#fef7ff",
  extraPrecache: [{ from: ".engine/engine.js", to: "/engine.js" }],
};

export const DEV_PORT = 5181;
