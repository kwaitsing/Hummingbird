import { join } from "node:path";

export interface AppVersion {
  codename: string;
  build: number;
  /** "<codename>@b<NN>", e.g. "sharon@b01". */
  version: string;
}

const CODENAME_PATTERN = /^[a-z][a-z0-9-]*$/;

// Reads codename/build from the app's package.json. Same rules as Hummingbird (server/src/misc/version.ts).
// Re-read on every build so `bun run bump` takes effect in watch mode. Throws on an invalid file.
export const readAppVersion = async (appDir: string): Promise<AppVersion> => {
  const pkg = (await Bun.file(join(appDir, "package.json")).json()) as { codename?: unknown; build?: unknown };
  if (typeof pkg.codename !== "string" || !CODENAME_PATTERN.test(pkg.codename)) {
    throw new Error(`Invalid package.json "codename": must match ${CODENAME_PATTERN} (got ${JSON.stringify(pkg.codename)})`);
  }
  if (typeof pkg.build !== "number" || !Number.isInteger(pkg.build) || pkg.build < 1) {
    throw new Error(`Invalid package.json "build": must be a positive integer (got ${JSON.stringify(pkg.build)})`);
  }
  const build = pkg.build;
  return {
    codename: pkg.codename,
    build,
    version: `${pkg.codename}@b${String(build).padStart(2, "0")}`,
  };
};
