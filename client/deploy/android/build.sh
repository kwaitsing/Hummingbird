#!/usr/bin/env bash
# Builds the Hummingbird Slave APK. Runs where the toolchain is: inside the hb-android-build image
# (scripts/android.sh) or on a CI runner (.github/workflows/android.yml). Needs JDK 21, the Android SDK
# (ANDROID_HOME, build-tools with zipalign/apksigner), Node >= 22 and Bun.
#
#   client/deploy/android/build.sh signed     web build, cap sync, gradle assembleRelease, zipalign, apksigner
#   client/deploy/android/build.sh unsigned   the same without signing (F-Droid-like)
#
# Environment:
#   HB_OUT                     output directory (default <repo>/release)
#   signed mode, either
#     HB_KEYSTORE_PROPERTIES   keystore.properties (storeFile relative to it, storePassword, keyAlias, keyPassword)
#   or
#     HB_KEYSTORE, HB_KEY_ALIAS, HB_KEYSTORE_PASSWORD, HB_KEY_PASSWORD (defaults to the store password)
# Passwords are handed to apksigner through the environment (env:NAME), never on a command line.
set -euo pipefail

MODE=${1:-signed}
ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd -P)
ENDDEV="$ROOT/client/apps/enddev"
OUT=${HB_OUT:-$ROOT/release}

die() {
  printf 'android build failed: %s\n' "$*" >&2
  exit 1
}
step() { printf '\n==> %s\n' "$*"; }

[[ $MODE == signed || $MODE == unsigned ]] || die "usage: build.sh signed|unsigned"
for c in java node bun; do command -v "$c" >/dev/null 2>&1 || die "$c not found"; done
[[ -n ${ANDROID_HOME:-} && -d $ANDROID_HOME ]] || die "ANDROID_HOME is not set"

# zipalign/apksigner from the newest installed build-tools unless already on PATH.
if ! command -v apksigner >/dev/null 2>&1; then
  bt=$(ls -1d "$ANDROID_HOME"/build-tools/* 2>/dev/null | sort -V | tail -n 1)
  [[ -n $bt ]] || die "no build-tools in $ANDROID_HOME"
  PATH="$bt:$PATH"
fi

if [[ $MODE == signed ]]; then
  if [[ -n ${HB_KEYSTORE_PROPERTIES:-} ]]; then
    [[ -r $HB_KEYSTORE_PROPERTIES ]] || die "cannot read $HB_KEYSTORE_PROPERTIES"
    while IFS='=' read -r key value; do
      case $key in
        storeFile) HB_KEYSTORE=$value ;;
        storePassword) HB_KEYSTORE_PASSWORD=$value ;;
        keyAlias) HB_KEY_ALIAS=$value ;;
        keyPassword) HB_KEY_PASSWORD=$value ;;
      esac
    done < "$HB_KEYSTORE_PROPERTIES"
    [[ ${HB_KEYSTORE:-} == /* ]] || HB_KEYSTORE="$(dirname -- "$HB_KEYSTORE_PROPERTIES")/${HB_KEYSTORE:-}"
  fi
  [[ -n ${HB_KEYSTORE:-} && -r $HB_KEYSTORE ]] || die "keystore not found or not readable (run: ./scripts/android.sh keystore)"
  [[ -n ${HB_KEY_ALIAS:-} ]] || die "key alias not set"
  [[ -n ${HB_KEYSTORE_PASSWORD:-} ]] || die "keystore password not set"
  export HB_KEYSTORE_PASSWORD
  export HB_KEY_PASSWORD=${HB_KEY_PASSWORD:-$HB_KEYSTORE_PASSWORD}
fi

VERSION_NAME=$(node -e '
  const p = require(process.argv[1]);
  if (!/^[a-z][a-z0-9-]*$/.test(p.codename) || !Number.isInteger(p.build) || p.build < 1) process.exit(1);
  console.log(`${p.codename}-b${String(p.build).padStart(2, "0")}`);
' "$ENDDEV/package.json") || die "invalid codename/build in client/apps/enddev/package.json"

step "bun install --frozen-lockfile (client/)"
(cd "$ROOT/client" && bun install --frozen-lockfile)

step "web build (client/apps/enddev)"
(cd "$ENDDEV" && bun run build)

step "cap sync android"
(cd "$ENDDEV" && bunx cap sync android)

step "gradle assembleRelease ($VERSION_NAME, unsigned)"
(cd "$ENDDEV/android" && ./gradlew --no-daemon --console=plain clean assembleRelease)

UNSIGNED="$ENDDEV/android/app/build/outputs/apk/release/app-release-unsigned.apk"
[[ -f $UNSIGNED ]] || die "gradle did not produce $UNSIGNED"
mkdir -p -- "$OUT"
WORK=$(mktemp -d)
trap 'rm -rf -- "$WORK"' EXIT

step "zipalign"
zipalign -P 16 -f 4 "$UNSIGNED" "$WORK/aligned.apk"
zipalign -c -P 16 4 "$WORK/aligned.apk"

if [[ $MODE == unsigned ]]; then
  NAME="hummingbird-slave-$VERSION_NAME-unsigned.apk"
  cp -- "$WORK/aligned.apk" "$OUT/$NAME"
else
  NAME="hummingbird-slave-$VERSION_NAME.apk"
  step "apksigner sign (v2 + v3)"
  apksigner sign \
    --ks "$HB_KEYSTORE" --ks-key-alias "$HB_KEY_ALIAS" \
    --ks-pass env:HB_KEYSTORE_PASSWORD --key-pass env:HB_KEY_PASSWORD \
    --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false \
    --out "$WORK/signed.apk" "$WORK/aligned.apk"
  step "apksigner verify"
  apksigner verify --verbose "$WORK/signed.apk" | grep -E '^(Verifies|Verified using v[0-9] scheme)'
  printf 'certificate SHA-256: %s\n' \
    "$(apksigner verify --print-certs "$WORK/signed.apk" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p')"
  cp -- "$WORK/signed.apk" "$OUT/$NAME"
fi

(cd "$OUT" && sha256sum -- "$NAME" > "$NAME.sha256")
step "done"
printf 'apk:    %s\n' "${OUT#"$ROOT"/}/$NAME"
printf 'size:   %s bytes\n' "$(stat -c %s "$OUT/$NAME")"
printf 'sha256: %s\n' "$(cut -d' ' -f1 "$OUT/$NAME.sha256")"
