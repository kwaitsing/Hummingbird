import type { AppBuildOptions } from "@hummingbird/pwa";

// Shared by build.ts and dev.ts. Codename and build number live in package.json.
export const appOptions: Omit<AppBuildOptions, "watch"> = {
  appDir: import.meta.dir,
  name: "Hummingbird Master",
  shortName: "Master",
  description: "Hummingbird Master",
  id: "/",
  lang: "en",
  themeColor: "#f3edf7",
  backgroundColor: "#fef7ff",
};

export const DEV_PORT = 5180;
