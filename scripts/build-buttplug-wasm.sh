#!/usr/bin/env bash
# Rebuilds client/vendor/buttplug-wasm-blob from the pinned Buttplug submodule plus server/vendor/patches/*.patch.
# Everything runs in throwaway Docker containers (rust:1 for wasm-pack, node:22 for the vite wrapper).
# The submodule is left clean afterwards.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BP="$ROOT/server/vendor/buttplug"
OUT="$ROOT/client/vendor/buttplug-wasm-blob/lib"

[ -f "$BP/Cargo.toml" ] || { echo "submodule missing: git submodule update --init" >&2; exit 1; }
[ -z "$(git -C "$BP" status --porcelain)" ] || { echo "$BP has local changes; clean it first" >&2; exit 1; }

cleanup() {
  git -C "$BP" checkout -- .
  rm -rf "$BP/crates/buttplug_wasm/pkg" "$BP/wasm/node_modules" "$BP/wasm/packages/"*/node_modules "$BP/wasm/packages/blob/dist"
}
trap cleanup EXIT

for patch in "$ROOT"/server/vendor/patches/*.patch; do
  echo "applying $(basename "$patch")"
  git -C "$BP" apply "$patch"
done

docker run --rm -v "$BP:/src" -w /src rust:1 bash -c '
  set -e
  rustup target add wasm32-unknown-unknown
  curl -sSfL https://rustwasm.github.io/wasm-pack/installer/init.sh | sh
  wasm-pack build crates/buttplug_wasm --target web'

docker run --rm -v "$BP:/src" -w /src/wasm node:22 bash -c '
  set -e
  npm install --no-audit --no-fund
  cd packages/blob && npx vite build'

rm -rf "$OUT"
mkdir -p "$OUT/src"
cp "$BP"/wasm/packages/blob/dist/buttplug-wasm-blob.mjs "$BP"/wasm/packages/blob/dist/buttplug_wasm-*.js "$OUT/"
cp "$BP/wasm/packages/blob/dist/index.d.ts" "$OUT/src/"
cp "$BP/LICENSE" "$ROOT/client/vendor/buttplug-wasm-blob/LICENSE"
echo "built from buttplug $(git -C "$BP" rev-parse --short HEAD) into $OUT"
echo "now run: (cd client && bun install) and commit client/vendor/buttplug-wasm-blob and client/bun.lock"
