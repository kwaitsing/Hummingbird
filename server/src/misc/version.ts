import pkg from "../../package.json";

// Version is "<codename>@b<build>", e.g. "sharon@b01". Both fields live in package.json; `bun run bump` edits them.
const codenamePattern = /^[a-z][a-z0-9-]*$/;

// Throws at import time, so a bad package.json stops the server before it listens.
const readCodename = (value: unknown): string => {
  if (typeof value !== "string" || !codenamePattern.test(value)) {
    throw new Error(`Invalid package.json "codename": must match ${codenamePattern} (got ${JSON.stringify(value)})`);
  }
  return value;
};

const readBuild = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`Invalid package.json "build": must be a positive integer (got ${JSON.stringify(value)})`);
  }
  return value;
};

export const codename = readCodename(pkg.codename);
export const build = readBuild(pkg.build);
export const version = `${codename}@b${String(build).padStart(2, "0")}`;
