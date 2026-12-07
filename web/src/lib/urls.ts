export type EndpointKind = "controller" | "device";

// Plain http(s) link on the current host. Opened in a browser, the server redirects to the matching app;
// the apps connect to the same path over ws(s).
export function buildUrl(kind: EndpointKind, key: string): string {
  const scheme = location.protocol === "https:" ? "https:" : "http:";
  const path = kind === "controller" ? "control" : "device";
  return `${scheme}//${location.host}/${path}/${key}`;
}

// Replaces the secret part of a URL with bullets for display.
export function maskSecret(url: string, secret: string): string {
  return url.replace(secret, "•".repeat(8));
}
