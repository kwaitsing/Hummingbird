# Architecture: package APIs

Phase 0 scaffold. Plan: `docs/PLAN.md`. Every package is consumed from source (`exports` points at `src/index.ts`), so there is no package build step. Apps bundle with `@hummingbird/pwa`.

```
packages/ui     @hummingbird/ui    Candy pastel MD3 Expressive theme and components (React)
packages/core   @hummingbird/core  version, updater, service worker registration, busy registry, store, pairing, QR, wake lock
packages/pwa    @hummingbird/pwa   app build (Bun.build), manifest, service worker bundle, dev server
apps/controller            controller PWA (Hummingbird controller protocol)
apps/enddev                end-device bridge PWA (shell)
```

Conventions: TypeScript strict, `const` arrow functions only, no `function` declarations.

---

## @hummingbird/ui

Styles: in the app's `index.css`, write `@import "tailwindcss";` then `@import "@hummingbird/ui/theme.css";`. The theme file contains the `@theme` tokens: candy colour roles (`primary`, `secondary`, `tertiary`, `peach`, `sky`, `error`, and `accent` with `-container` and `on-` variants), the surface scale, radii (`rounded-shape-xs` to `rounded-shape-4xl`), springy easings (`--ease-spring-fast`, `--ease-spring-default`, `--ease-spring-slow`, `--ease-effects`, with `--ease-spring` as the default) and durations (`--duration-fast`, `--duration-default`, `--duration-slow`, used as `duration-(--duration-default)`). It also has light and dark palettes, the `candy-hero` gradient, the `shape-cookie`, `shape-flower` and `shape-squircle` clip-path utilities, `.md-slider`, dialog animation and bottom-sheet rules, scroll lock while a dialog is open, `.anim-pulse`, `.anim-wavy`, `.anim-bob`, and reduced-motion handling. Its `@source "./"` line makes Tailwind scan the component sources.

Hero accent: an app retargets its top bar and FAB by overriding `--md-accent`, `--md-on-accent`, `--md-accent-container`, `--md-on-accent-container` and the `--md-hero-a` / `-b` / `-c` gradient stops on `:root` after importing the theme. Default accent is primary (bubblegum). Controller keeps it; Bridge uses mint; the dashboard (web/) uses lavender.

| Export | Signature | Purpose |
| --- | --- | --- |
| `Button` | `({ variant?: "filled" \| "tonal" \| "errorTonal" \| "error" \| "text", block?: boolean, ...button })` | Pill button with press-morph. |
| `IconButton` | `({ icon: IconName, label: string, tonal?: boolean, ...button })` | 44px icon button; `label` is the accessible name and tooltip. |
| `Fab` | `({ icon, label, onClick, extended?, small?, placement?: "fixed" \| "static", pulse?, disabled?, tone?: "accent" \| "error" })` | FAB: 64px by default, 44px with `small`, labelled pill with `extended`. `fixed` pins bottom-right. `pulse` draws attention. `tone` defaults to `accent` (the app's hero colour); `error` is for stop actions. |
| `Chip` | `({ tone?: "neutral" \| "ok" \| "outline" \| "error" \| CandyTone, small?, title?, onClick?, children })` | Status chip. Renders a `<button>` when `onClick` is set. `CandyTone` is `primary \| secondary \| tertiary \| peach \| sky` for categories. |
| `Slider` | `({ label, value, min, max, step?, format?: (v) => string, disabled?, tone?: CandyTone, onChange(v), onCommit?(v) })` | Thick MD3 slider. `tone` colours the filled track and handle (default `primary`). `onChange` on every move; `onCommit` once on pointer up or key up. |
| `Switch` | `({ checked, onChange(checked), label, disabled? })` | Accessible MD3 switch; `label` is its accessible name. |
| `DialogProvider` | `({ children })` | Mounts the single app dialog. Put it in the router root. |
| `NativeDialog` | `({ open, onDismiss, children, label? })` | Native dialog; compact displays use a bottom sheet. Escape and backdrop dismiss. Supply `label` for an accessible name. |
| `TextField` | `({ label, ...input })` | Labelled MD3 outlined text field with focus and disabled states. |
| `useDialogs` | `() => { confirm(title, ok, danger?): Promise<boolean>; prompt(title, initial, ok): Promise<string \| null> }` | Confirm and name prompts. Dismiss resolves `false` / `null`. Must be used below `DialogProvider`. |
| `SnackbarProvider` | `({ children })` | Toast host. Put it in the router root. |
| `useToast` | `() => (message: string) => void` | Shows a 2.6 s toast. |
| `TopAppBar` | `({ title, client, server?, clientLabel?, serverLabel?, hideServer?, leading?, trailing? })` | Sticky candy hero band with a bold rounded title and the two-line version block. `leading` / `trailing` slots for back and action buttons. Its gradient follows the app's hero accent. |
| `VersionLine` | `({ client, server?, clientLabel?, serverLabel?, hideServer? })` | `server: …` / `client: …` lines. `server` shows `—` when null or undefined. |
| `Card` | `({ variant?: "filled" \| "outlined", ...div })` | Rounded surface for grouping. Sets no padding; pass `p-*` through `className`. |
| `Shape` | `({ kind?: "cookie" \| "flower" \| "squircle", morph?: boolean, className?, children? })` | Clip-path outline for avatars, badges, hero and empty states. Colour it with `bg-*` and `text-*`. `morph` turns the cookie into a flower on hover. Decorative. |
| `SegmentedButtons` | `<T extends string>({ label, options: { value: T, label }[], value: T, onChange(v: T), disabled? })` | Connected segmented buttons. A `role="group"` with `aria-pressed` options. |
| `WavyIndicator` | `()` | Wavy loading indicator. Decorative; announce busy state in the owner. |
| `candyTone` | `(index: number) => CandyTone` | Categorical tone by index (pink, lavender, mint, peach, sky, then repeat). |
| `CANDY_SWATCH`, `CANDY_SOLID` | `Record<CandyTone, string>` | Container swatch (bg and on-container text) and solid fill (bg and on-colour text) classes per tone. |
| `candyColor` | `(tone: CandyTone) => string` | `var(--md-<tone>)`, for inline `style` custom properties. |
| `CANDY_TONES`, `CandyTone` | constant and type | The five candy tones. |
| `QrCode` | `({ text: string, label: string, className? })` | QR code of `text` as React SVG (`qrcode-generator`, error correction M), black on white with a 4-module quiet zone. `label` is the accessible name. |
| `EmptyState` | `({ icon: IconName, label: string })` | Centered morphing flower with the icon, and a short label. |
| `Icon` | `({ name: IconName, className? })` | Inline SVG, `currentColor`. |
| `ICON_NAMES` | `IconName[]` | Every icon name. |
| `IconName` | type | `add, back, delete, edit, play, pause, stop, record, qr, link, paste, bluetooth, battery, settings, wave, check, close, more, upload, download, logout, refresh, eye, eyeOff, copy, layers, sparkle`. |
| `cx` | `(...parts: Array<string \| false \| null \| undefined>) => string` | Class-name join. |

Deviations from Hummingbird: `askName` is renamed `prompt`; `plus`, `trash` and `rotate` are renamed `add`, `delete` and `refresh`; `VersionLine` and `TopAppBar` take `client` as a prop, so `@hummingbird/ui` does not import `@hummingbird/core`.

---

## @hummingbird/core

All exports come from `packages/core/src/index.ts`.

### Version (`version.ts`)

| Export | Signature | Purpose |
| --- | --- | --- |
| `APP_VERSION` | `string` | This app's `<codename>@bNN`, replaced at bundle time from `__APP_VERSION__`. |
| `getServerVersion` | `() => string \| null` | Last known server version. |
| `setServerVersion` | `(version: string \| null) => void` | Stores the server version and notifies subscribers. |
| `subscribeServerVersion` | `(listener: () => void) => () => void` | Subscribe to server version changes. |
| `useServerVersion` | `() => string \| null` | React hook for the server version. |
| `loadServerVersion` | `(healthzUrl: string) => Promise<void>` | Fetches `{ data: { version } }` from a Hummingbird `/healthz` URL. Failures leave the value unchanged. |

### Busy registry (`busy.ts`)

| Export | Signature | Purpose |
| --- | --- | --- |
| `registerBusy` | `(check: () => boolean) => () => void` | Adds a busy predicate (e.g. "pattern playing", "toy connected"). Returns the remover. |
| `isBusy` | `() => boolean` | True when a `<dialog open>` is shown or any predicate returns true. |
| `useBusyWhile` | `(busy: boolean) => void` | Hook: marks the component busy while `busy` is true. Unregisters on unmount. |

### Updater (`updater.ts`)

| Export | Signature | Purpose |
| --- | --- | --- |
| `useVersionUpdater` | `(options?: { refreshServer?: () => Promise<void> }) => void` | Mount once in the router root. Every 30 s, on tab focus and on `online`: checks `/version.json` and the service worker. Reloads when the web version or the server version changes. Reloads are deferred until `isBusy()` is false, checked every second. Loop guard: a target already reloaded for in `sessionStorage` is not reloaded again. |

Server-version reloads use a baseline: the first server version seen in the page is the baseline, and only a later change triggers a reload.

### Service worker (`sw-register.ts`)

| Export | Signature | Purpose |
| --- | --- | --- |
| `registerServiceWorker` | `(url?: string) => Promise<void>` | Registers `/sw.js` (default). Call once from `main.tsx`. No-op without service worker support. |
| `hasWaitingWorker` | `() => boolean` | True when a new worker is installed and waiting. |
| `activateWaitingWorker` | `() => boolean` | Posts `SKIP_WAITING` to the waiting worker. Returns false when none is waiting. The updater calls this only when idle. |
| `checkServiceWorker` | `() => Promise<void>` | Asks the browser to look for a new `/sw.js`. |
| `onControllerChange` | `(listener: () => void) => () => void` | Fires after activation that `activateWaitingWorker` requested. The updater reloads on it. |

### Store (`store.ts`)

IndexedDB database `hummingbird`. Each collection is an object store, created on first use. Keys are strings. Values must be structured-cloneable. Writes notify listeners in this tab and, through `BroadcastChannel("hummingbird.store")`, in other tabs. Define collections at module scope so the hook sees a stable object.

| Export | Signature | Purpose |
| --- | --- | --- |
| `collection` | `<T>(name: string) => Collection<T>` | Handle for one collection. |
| `Collection<T>` | `{ name; get(key); put(key, value); delete(key); list(); subscribe(listener) }` | `get` returns `T \| undefined`; `list` returns `Entry<T>[]` ordered by key; `subscribe` returns the unsubscribe function. |
| `useCollection` | `<T>(c: Collection<T>) => Entry<T>[] \| undefined` | Live list. `undefined` until the first load, and stays `undefined` if IndexedDB is unavailable. |
| `Entry<T>` | `{ key: string; value: T }` | |

### Pairing (`pairing.ts`)

Addresses: `https://host/control/<32 lowercase hex>` (controller; old `/buttplug/` links parse as `control`) and `https://host/device/<32 hex>` (end-device); `http`/`ws`/`wss` are accepted too and `Pairing.url` is always the `ws(s)` form. `shareLink(pairing)` gives the `http(s)` form for sharing. Deep link: `https://<app-host>/#/pair?url=<encodeURIComponent(address)>`. The fragment never reaches a server.

| Export | Signature | Purpose |
| --- | --- | --- |
| `parsePairingUrl` | `(input: string, expected?: PairingKind) => PairingResult` | Validates scheme (ws/wss), path kind and key. Rejects credentials, query and fragment. Upper-case hex is lowercased. `expected` rejects a valid address of the other kind. |
| `buildDeepLink` | `(appOrigin: string, pairingUrl: string) => string` | Builds `…/#/pair?url=…`. |
| `readDeepLink` | `(hash?: string) => string \| null` | Extracts the raw `url` from a `#/pair?url=` hash (defaults to `location.hash`). Not validated. |
| `redactPairing` | `(pairing: Pairing) => string` | Display form: `host/kind/abcd…`. |
| `Pairing` | `{ kind: "control" \| "device"; url: string; host: string; key: string }` | `url` is canonical. |
| `PairingResult` | `{ ok: true; pairing: Pairing } \| { ok: false; reason: string }` | `reason` is an English message suitable for display. |

### QR (`qr.tsx`)

| Export | Signature | Purpose |
| --- | --- | --- |
| `QrScanner` | `({ onResult(text: string), onError?(error: Error), className? })` | Live camera view. Uses `BarcodeDetector` when available, otherwise jsQR on frames scaled to 640 px wide. Calls `onResult` once, then stops. Stops all tracks on unmount. Fills its parent unless `className` is set. |

Deviation: the spec listed `onClose`. The close control belongs to the caller's overlay, so the scanner takes `onError` instead.

### Wake lock (`wakelock.ts`)

| Export | Signature | Purpose |
| --- | --- | --- |
| `createWakeLock` | `() => WakeLock` | `WakeLock = { acquire(): Promise<void>; release(): Promise<void>; isHeld(): boolean }`. Re-requests the lock when the tab becomes visible while acquired. No-op without the API. |
| `useWakeLock` | `(active: boolean) => void` | Holds the screen wake lock while `active` is true. |

---

## @hummingbird/pwa

Used from each app's `build.ts` and `dev.ts`.

| Export | Signature | Purpose |
| --- | --- | --- |
| `buildApp` | `(options: AppBuildOptions) => Promise<boolean>` | Builds `src/index.html` into `<appDir>/dist`. With `watch: true`, keeps rebuilding on `src/`, `public/` and `package.json` changes (120 ms debounce, never two builds at once). In watch mode the service worker is the no-op version. |
| `serveDev` | `({ dir: string; port: number }) => Server` | Static server on `127.0.0.1`. See rules below. |
| `readAppVersion` | `(appDir: string) => Promise<AppVersion>` | Reads and validates `codename` and `build` from `package.json`. Same rules as Hummingbird. |
| `buildManifest` | `(options: ManifestOptions) => object` | Builds the web app manifest. |
| `ICON_FILES` | `{ svg, png192, png512, maskable512 }` | Required icon file names in `public/`. |
| `AppBuildOptions` | see below | |
| `AppVersion` | `{ codename: string; build: number; version: string }` | |

```ts
interface AppBuildOptions {
  appDir: string;                  // absolute app directory
  name: string;                    // manifest name
  shortName: string;               // manifest short_name
  description?: string;            // defaults to name
  id?: string;                     // defaults to "/"
  lang?: string;                   // defaults to "en"
  themeColor: string;              // manifest + theme-color
  backgroundColor: string;         // manifest background_color
  extraPrecache?: Array<{ from: string; to: string }>; // copied into dist/<to> (relative from appDir); precached too
  watch?: boolean;
}
```

### Build output

`dist/` contains:
- `index.html`, with the favicon, manifest and Apple touch icon links injected, and `<script>`/`<link>` tags rewritten to `/assets/…`.
- `assets/*`, hashed JS, CSS and source maps.
- `manifest.webmanifest`, `version.json` (`{ "version": "sharon@b01" }`), `sw.js`.
- Everything in `public/` (icons are required: `icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`).

`version.json` and `sw.js` are never precached. Source maps are emitted but not precached.

### Service worker (generated from `packages/pwa/src/sw.ts`)

Cache name per build: `hummingbird-<appdir>-<codename>-bNN`. Strategies: precache on install (fetched with `cache: "reload"`). The worker waits until a `SKIP_WAITING` message. `activate` deletes older `hummingbird-<appdir>-` caches and claims clients. `/sw.js` and `/version.json` are network-only. Navigations are network-first with the cached `/index.html` as fallback. `/assets/*` and precached files are cache-first. Other requests go to the network.

The dev no-op worker installs, deletes this app's caches, and unregisters itself. It never serves cached files.

### serveDev rules

- Only GET and HEAD. Other methods get 405.
- Undecodable paths, NUL bytes and traversal get 400.
- Symlinks that resolve outside `dist/` get 404.
- An existing file is served with its MIME type. `.webmanifest` is `application/manifest+json`; `.wasm` is `application/wasm`.
- Missing paths with a file extension (`/assets/x.js`) get 404.
- Missing extensionless paths get `index.html` (SPA fallback).
- `/sw.js` and `/version.json` are `no-store`. Everything else is `no-cache`.
- `index.html` is missing: 503 ("app is building").

---

## Known constraints for the next phases

- The production CSP (`connect-src 'self' wss: ws:`) blocks `fetch` to other HTTP(S) origins. `loadServerVersion` only works for a same-origin `/healthz`. Read the server version over the WebSocket, or add the server to CSP.
- Only enddev uses `buttplug-wasm` 3.x (with `buttplug` 4.x) as its local BLE engine; the controller has no Buttplug dependency.
- Network boundary: Master ↔ `/control/<controllerKey>` uses Hummingbird controller protocol v1; Slave ↔ `/device/<deviceKey>` uses Hummingbird device protocol v1. Both carry JSON objects with a `type` field, on direct and hub channels alike. Buttplug messages remain local to the Slave's embedded engine and are translated by the bridge.
- `/buttplug/<key>` is a legacy pairing-link alias only, not a Buttplug WebSocket endpoint. Wire formats and migration behavior are documented in [`../../docs/PROTOCOL.md`](../../docs/PROTOCOL.md).
