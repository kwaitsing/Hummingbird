export interface ManifestOptions {
  name: string;
  shortName: string;
  description?: string;
  lang?: string;
  id?: string;
  themeColor: string;
  backgroundColor: string;
}

// Icons the builder requires in public/ (see requiredIcons in build.ts).
export const ICON_FILES = {
  svg: "icon.svg",
  png192: "icon-192.png",
  png512: "icon-512.png",
  maskable512: "icon-maskable-512.png",
} as const;

// Standalone install manifest served at /manifest.webmanifest.
export const buildManifest = (options: ManifestOptions): Record<string, unknown> => ({
  id: options.id ?? "/",
  name: options.name,
  short_name: options.shortName,
  description: options.description ?? options.name,
  lang: options.lang ?? "en",
  start_url: "/",
  scope: "/",
  display: "standalone",
  theme_color: options.themeColor,
  background_color: options.backgroundColor,
  icons: [
    { src: `/${ICON_FILES.svg}`, sizes: "any", type: "image/svg+xml", purpose: "any" },
    { src: `/${ICON_FILES.png192}`, sizes: "192x192", type: "image/png", purpose: "any" },
    { src: `/${ICON_FILES.png512}`, sizes: "512x512", type: "image/png", purpose: "any" },
    { src: `/${ICON_FILES.maskable512}`, sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
});
