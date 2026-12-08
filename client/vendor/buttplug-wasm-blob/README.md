# buttplug-wasm-blob (Hummingbird build)

This replaces the npm package `buttplug-wasm-blob` for the Slave app (`apps/enddev`). The root `client/package.json` maps it in through `overrides`. The npm `buttplug-wasm` connector is unchanged and loads this blob.

The Buttplug WASM engine has its device database compiled in, and `createServer()` accepts no device config. Device profiles that upstream lacks can only be added by rebuilding the blob.

- Source: https://github.com/buttplugio/buttplug at the commit pinned by the submodule `server/vendor/buttplug` (`179b0d93` at the time of writing)
- Patches applied: `server/vendor/patches/*.patch`
  - `0001-galaku-peach-air-k133.patch`: Galaku Peach Air (BLE name `K133`, existing `galaku` protocol). Feature 0 is vibrate (0–100). Feature 1 is constrict (0–100), which drives the suction pump.
  - `0002-k133-battery.patch`: Feature 2 reads the battery by subscribing to `0x1002` and writing `2381BBABD2CED323BBA33BC2` to `0x1001`. K133 replies are encrypted 12-byte frames; the percentage is decoded byte 4. The first wire byte varies even at a constant charge.
- Rebuild: `scripts/build-buttplug-wasm.sh`. It uses Docker, so nothing is installed on the host.
- The output goes in `lib/`, not `dist/`, because `dist` is git- and docker-ignored.

## Removing this once upstream has it

Upstream PR: `kwaitsing/buttplug:feat/galaku-peach-air` → `buttplugio/buttplug:dev` (commit `a11d779c`, "feat: Adding support for Galaku Peach Air").

A merge alone isn't enough, because Hummingbird uses the npm package. Remove this only when all of these hold:

1. The PR is merged.
2. A published npm `buttplug-wasm-blob` / `buttplug-wasm` release contains it. Upstream's publish-wasm workflow can lag the merge.
3. That release fits enddev's range (`buttplug-wasm: ^3`). A 4.x needs a deliberate upgrade and a check of the connector API.

Check against the npm build: K133 must come up as "Galaku Peach Air" with vibrate (0–100) at index 0 and constrict (0–100) at index 1. On tx (`0x1001`):
- vibrate 50% writes `2381BBABD27B44613BA33BE4`
- constrict 50% writes `2381BBABD27B4433ED433BE4`
- stop writes `2381BBABD27B4433BBA33BF2`

Also verify that a battery read returns the actual charge, not just a number in range. The captured full-charge reply `072736468B176747D746373D` should report 100%, not 7%. The device-profile PR alone does not fix the decoder.

Then remove:
- `client/vendor/buttplug-wasm-blob/` (this package)
- the `"buttplug-wasm-blob": "file:./vendor/buttplug-wasm-blob"` override in `client/package.json`, then run `bun install` in `client/` to restore `bun.lock`
- the `COPY vendor/buttplug-wasm-blob …` line in `client/deploy/Dockerfile`
- the `buttplug-wasm-blob` row change in `client/THIRD_PARTY_NOTICES.md` (back to the npm version)
- `server/vendor/patches/0001-galaku-peach-air-k133.patch`
- `server/vendor/patches/0002-k133-battery.patch`
- `scripts/build-buttplug-wasm.sh`, unless other device patches remain

Also bump the `server/vendor/buttplug` submodule to a commit that contains the change, so the server's config matches the engine.

License: BSD-3-Clause, © Nonpolynomial Labs, LLC. See `LICENSE`.
