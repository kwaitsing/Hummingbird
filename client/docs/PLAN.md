# Hummingbird client apps — implementation plan

Two installable PWAs that talk to a Hummingbird server.

```
controller PWA ──controller protocol WS──▶ Hummingbird ◀──device protocol WS── enddev PWA ──Web Bluetooth──▶ toy
```

Stack: React 19 + React Router 7 + Tailwind v4, bundled with `Bun.build` and `bun-plugin-tailwind`. No Vite. Material Design 3 Expressive, the same visual language as the Hummingbird dashboard. No prose in the UI beyond labels.

## Repo layout (Bun workspaces, in `client/`)

```
apps/controller/      controller PWA (Hummingbird controller protocol)
apps/enddev/          end-device bridge PWA (buttplug-wasm + Web Bluetooth)
packages/ui/          MD3 tokens (@theme), Button, IconButton, Fab, Chip, Slider, Dialog, Snackbar, TopAppBar, VersionLine
packages/core/        pairing URL parse/validate, QR scan, IndexedDB store, wake lock, updater, versions
packages/pwa/         shared build: Bun.build, manifest, service worker generation, version.json, icons
deploy/               Caddyfile, Dockerfile, docker-compose.yml
docs/                 this plan, ARCHITECTURE.md
```

Each app has a `codename`/`build` version starting at `sharon@b01`, shown under the title as `server:` / `client:` like the dashboard.

## PWA (shared, `packages/pwa`)

- `build.ts` per app calls the shared builder. Output is `dist/` with `index.html`, `/assets/*` (hashed), `manifest.webmanifest`, `sw.js`, `version.json` and icons (SVG plus 192/512/maskable PNGs, pre-rendered once and committed).
- The service worker is plain TypeScript bundled separately by `Bun.build`, with the precache list and version injected at build time.
  - Hashed assets are cache-first. `index.html` is network-first with cache fallback.
  - `version.json` is never cached.
  - The buttplug-wasm blob (about 6.7 MB) is precached, so the end-device app works offline after the first load. It still needs the server to relay anything.
- Updates: a new service worker waits. The app activates it and reloads only when idle. Idle means nothing is playing in the controller, and no toy is connected or relay link open in enddev. This reuses the dashboard's version-mismatch logic and loop guard.
- SPA fallback is limited to extensionless paths.

## Pairing (both apps)

- **Paste URL:** `wss://host/control/<key>` for the controller (old `/buttplug/<key>` links are rewritten), `wss://host/device/<key>` for enddev. The app validates the path kind.
- **QR scan:** uses the `BarcodeDetector` API, with `jsqr` as a fallback (the one extra dependency).
- **Deep link:** `https://<app-host>/#/pair?url=<encoded ws url>`. The key travels in the fragment, so it never reaches any server log.
- Saved servers live in IndexedDB.
- **Hummingbird changes:** the dashboard gets QR and Open buttons next to each URL. App base URLs come from new env vars `CONTROLLER_APP_URL` and `ENDDEV_APP_URL`, exposed in `/api/state`. Small changes to the Hummingbird server, web app and docs.

## Controller app

Speaks the Hummingbird controller protocol v1 (server `docs/PROTOCOL.md`) over one WebSocket per channel, `lib/control.ts` + `lib/session.tsx`. On a hub the same socket carries the hub frames, which `lib/hub.tsx` consumes. No Buttplug client is involved.

Routes:
- `/` servers: a multi-server list with add (paste, QR or deep link), rename, delete and status.
- `/s/:id` session:
  - devices and features with per-output sliders (vibrate, rotate, oscillate, constrict, position and so on, using the advertised ranges) and battery chips;
  - an always-visible stop-all FAB;
  - pattern assignment per feature, or "all vibrators".
- `/patterns`: a library of built-in and recorded patterns, with a waveform preview.
- `/patterns/:id`: the editor (name, loop, speed ×0.25 to ×4, interpolation step or linear, delete, export).
- `/record`: the recorder.

### Patterns

```ts
interface Pattern {
  id: string;
  name: string;
  builtin: boolean;
  duration: number;          // ms
  points: { t: number; v: number }[]; // t in ms, v in 0..1
  loop: boolean;
  interpolation: "linear" | "step";
}
```

- **Built-ins:** wave (sine), pulse, ramp up, ramp down, heartbeat, staircase, random-walk (generated once with a seed).
- **Playback engine** (`packages/core`):
  - a 20 Hz scheduler driven by `performance.now()` samples the pattern;
  - each value is scaled into the feature's range and sent with `OutputCmd`;
  - repeated values are skipped, and sends are throttled to the device's `DeviceMessageTimingGap`;
  - several features can play different patterns at once;
  - stop-all cancels everything first, then sends `StopCmd`.
- A Screen Wake Lock is held while a session is playing, because mobile browsers throttle background tabs.

### Recording on tap

- The record screen is a full-bleed touch pad.
  - **Press:** records intensity while the finger is down. Intensity comes from the vertical position (top = 1), or from `PointerEvent.pressure` when the hardware reports real pressure.
  - **Tap:** records a short burst.
  - **Release:** drops to 0.
  - Multi-touch takes the maximum.
- Input is sampled at 30 Hz into `{t, v}` points. A live waveform draws on a canvas as you go.
- The live output toggle is on by default. While recording, values also drive the selected features, so you feel what you record.
- On stop:
  - trailing silence is trimmed;
  - the point list is simplified with Ramer–Douglas–Peucker (ε ≈ 0.02);
  - then you get a preview with play, save and discard. The pattern is named automatically ("Recording 3"), and renaming is optional.
- **Overdub:** records over an existing pattern by replacing it from the start of a time window. This is version 1.1 and optional.
- Patterns are stored in IndexedDB, with JSON export/import (share sheet where available, otherwise download/upload).

## Enddev app (bridge)

Runs `buttplug-wasm` 3.x in the page. That is the official Buttplug engine compiled to WASM, using the Web Bluetooth hardware manager. The app holds a local Buttplug client to that embedded engine and bridges it to the Hummingbird device protocol:

| Device protocol (server → device) | local action |
| --- | --- |
| `welcome` | send `device.add` for every connected toy |
| `output {id, feature, output, value}` | `OutputCmd` on the local device and feature |
| `stop {id?}` | stop the device, or `stopAllDevices` |
| `input.read` / `input.subscribe` / `input.unsubscribe` | `InputCmd` read/subscribe/unsubscribe, then reply with `input.reading` |
| `scan.start` | **cannot start Bluetooth remotely.** Web Bluetooth `requestDevice` needs a user gesture. Shows a pulsing "Add toy" FAB; replies `scan.finished` after a local pick or a timeout. |

- **Local device added:** sends `device.add` with `id` = the toy's `DeviceName#index` (stable for the session), `protocol: "buttplug-wasm"`, and `features` converted from the v4 `DeviceFeatures` to the v5 config format. Hummingbird accepts custom features, so no protocol-table lookup is needed.
- **Local device removed:** sends `device.remove`.
- **Link:** a single paired server, reconnecting with exponential backoff. Toys are re-announced after reconnect. A Wake Lock is held while linked.
- **UI:** link status, a toy list with battery and a live output level bar per feature, the "Add toy" FAB, and a local stop button.
- **Unsupported browsers** (no `navigator.bluetooth`, which includes iOS Safari) show a single clear blocked state.
- **Dev/test mode:** `?sim=1` uses a fake local device instead of Bluetooth, so the whole bridge can be tested headless against a Hummingbird dev server.

## Hosting (separate origins)

- `deploy/docker-compose.yml` runs one Caddy container, built with Bun build stages for both apps. It listens on `:8080` as non-root, with `auto_https off` because the outer proxy terminates TLS.
- Sites are matched by host: `{$CONTROLLER_HOST}` serves `/srv/controller` and `{$ENDDEV_HOST}` serves `/srv/enddev`.
- Headers:
  - `/sw.js` and `/version.json` are `no-store`; `/assets/*` are immutable;
  - the manifest is served as `application/manifest+json`;
  - `Service-Worker-Allowed: /`.
- **CSP:**
  - `connect-src 'self' wss: ws:`, since the user enters any server;
  - enddev adds `script-src 'self' 'wasm-unsafe-eval'` for the WASM engine;
  - `frame-ancestors 'none'`.
- The PWA install and Web Bluetooth require HTTPS, which the outer proxy provides. Local development works on `localhost`.

## Delegation

| Phase | Work | Model |
| --- | --- | --- |
| 0 | Workspace scaffold, `packages/ui` (port from Hummingbird web), `packages/pwa` builder + SW, `packages/core` basics | Haiku 5.5 medium |
| 1a | Controller app: servers, session, sliders, playback engine, patterns | GPT-6.1 Terra medium |
| 1b | Controller recorder (touch pad, sampling, RDP, preview, live output) | Haiku 5.5 medium |
| 1c | Enddev bridge (buttplug-wasm ↔ device protocol, sim mode) | GPT-6.1 Terra medium |
| 2 | Hummingbird: QR/Open buttons, `*_APP_URL` env, `/api/state` | Haiku 5.5 medium |
| 3 | Deploy: Caddy, Dockerfile, compose, README | Haiku 5.5 medium |
| 4 | Verification: build/typecheck; headless Chromium E2E against the Hummingbird dev server (controller ⇄ server ⇄ enddev `?sim=1`); record, save and replay a pattern; PWA installability (manifest + SW); offline reload; update flow | Sonnet 5.5 medium |

Phases 1a, 1b and 1c run in parallel after phase 0. Phase 2 and phase 3 run in parallel with phase 1.

## Known limits

- Web Bluetooth works in Chrome and Edge on Android, desktop, and ChromeOS. It does not work in iOS Safari or Firefox.
- On mobile, the enddev app must stay in the foreground with the screen on. Wake Lock helps, but the OS can still suspend a backgrounded page.
- The enddev app is a large first download because of the WASM engine. After that it is cached.
- Licences: the client apps are AGPL-3.0. `buttplug` and `buttplug-wasm` (enddev only) are BSD-3-Clause, which is compatible; their notices are kept in the bundled `THIRD_PARTY_NOTICES`.
