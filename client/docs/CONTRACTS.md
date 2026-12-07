# Phase 1 contracts

These are the file-ownership and interface rules for the agents working in parallel. Read them together with `PLAN.md` and `ARCHITECTURE.md`.

## Server version from apps

The apps run on other origins than Hummingbird. Each app derives `https://<host>/healthz` from the paired `wss://<host>/...` URL (and `http://` for `ws://`), and calls `loadServerVersion(url)`. Hummingbird will send `Access-Control-Allow-Origin: *` on `/healthz` (Phase 3). App CSP: `connect-src 'self' https: http: wss: ws:`.

## Controller: ownership

| Owner | Files |
| --- | --- |
| **1a core** | everything in `apps/controller/src` **except** `src/recorder/**` |
| **1b recorder** | `apps/controller/src/recorder/**` only |

1a registers the recorder routes by importing `RecordPage` from `./recorder/RecordPage`. 1b creates that file first; a stub is fine.

- `/record`: records without live output.
- `/s/:id/record`: records with live output to the session's targets.

## Controller: shared modules (written by 1a, used by 1b)

```ts
// apps/controller/src/lib/patterns.ts
export interface PatternPoint { t: number; v: number }        // t ms from start, v 0..1
export interface Pattern {
  id: string; name: string; builtin: boolean;
  duration: number;                                            // ms
  points: PatternPoint[];
  loop: boolean;
  interpolation: "linear" | "step";
  createdAt: number;
}
export const patterns: Collection<Pattern>;                    // @hummingbird/core collection("patterns")
export const savePattern: (p: Omit<Pattern, "id" | "builtin" | "createdAt"> & { id?: string }) => Promise<Pattern>;
export const nextRecordingName: () => Promise<string>;         // "Recording N"
export const sampleAt: (p: Pattern, tMs: number) => number;    // 0..1, honours interpolation
export const usePatterns: () => Pattern[] | undefined;         // built-ins first, then saved
```

```ts
// apps/controller/src/lib/session.tsx
export interface OutputTarget {
  key: string;                       // `${deviceIndex}:${featureIndex}:${output}`
  deviceIndex: number; featureIndex: number;
  output: string;                    // v4 output type, e.g. "Vibrate"
  label: string;                     // short, e.g. "Edge · Vibrate 1"
}
export interface SessionApi {
  status: "connecting" | "connected" | "disconnected";
  targets: OutputTarget[];
  selected: string[];                // target keys picked for live/pattern output
  setSelected: (keys: string[]) => void;
  setLevel: (key: string, level: number) => void;   // 0..1, throttled + deduped internally
  stopAll: () => Promise<void>;
}
export const useSession: () => SessionApi | null;  // null outside a /s/:id route
```

`RecordPage` uses `useSession()`. When the result is not null it sends live output with `setLevel` for each `selected` key, and calls `stopAll` when recording ends. It saves recordings through `savePattern` and `nextRecordingName`. Its preview uses `sampleAt`.

## Enddev: bridge identity

- Local toys get `id = "<DeviceName>#<index>"`, `protocol: "buttplug-wasm"`, and `features` converted from v4 `DeviceFeatures` into the Hummingbird device protocol (v5 config) format: lowercase snake_case output and input keys, `value` ranges, and `description`.
- A device protocol `output.value` arrives in the advertised range. Pass it unchanged as the v4 `OutputCmd` value.
