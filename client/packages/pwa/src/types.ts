export interface AppBuildOptions {
  /** Absolute path to the app directory (contains package.json, src/index.html, public/). */
  appDir: string;
  /** Manifest `name`. */
  name: string;
  /** Manifest `short_name`. */
  shortName: string;
  /** Manifest description; defaults to the app name. */
  description?: string;
  /** Manifest identity and language; default to / and en. */
  id?: string;
  lang?: string;
  /** Manifest and <meta name="theme-color"> color. */
  themeColor: string;
  /** Manifest `background_color`, used for the install splash. */
  backgroundColor: string;
  /**
   * Files the build does not emit that must ship with the app (e.g. a WASM blob from node_modules).
   * Each is copied to `to` inside dist/. Every emitted file, including these, is precached by the service worker.
   */
  extraPrecache?: Array<{ from: string; to: string }>;
  /** Keep running: rebuild on src/, public/ and package.json changes. Uses the no-op service worker. */
  watch?: boolean;
}

export interface PrecacheEntry {
  /** URL path, e.g. "/assets/index-abc.js". */
  url: string;
  /** Content hash; a changed file produces a changed revision. */
  revision: string;
}
