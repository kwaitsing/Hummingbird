export type EndpointKind = "controller" | "device" | "index";

// Plain http(s) link on the current host. Opened in a browser, the server redirects to the matching app;
// the apps connect to the same path over ws(s).
export function buildUrl(kind: EndpointKind, key: string): string {
  const scheme = location.protocol === "https:" ? "https:" : "http:";
  const path = kind === "controller" ? "control" : kind;
  return `${scheme}//${location.host}/${path}/${key}`;
}

// Replaces the secret part of a URL with bullets for display.
export function maskSecret(url: string, secret: string): string {
  return url.replace(secret, "•".repeat(8));
}

// Opens `url` in a companion app: <app>/#/pair?url=<url> (the apps' deep-link format, see client core pairing.ts).
// The fragment never reaches the app's host. Used where the server cannot pick the app itself (an index link
// serves both sides).
export function appLink(appOrigin: string, url: string): string {
  return `${appOrigin.replace(/\/$/, "")}/#/pair?url=${encodeURIComponent(url)}`;
}
