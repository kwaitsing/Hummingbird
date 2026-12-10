#!/usr/bin/env bash
# Android build of the Slave app (client/apps/enddev, Capacitor). Everything runs in Docker; the host only
# needs docker, sha256sum and openssl (or /dev/urandom + base64).
#
#   ./scripts/android.sh [build]    signed release APK: release/hummingbird-slave-<versionName>.apk + .sha256
#   ./scripts/android.sh unsigned   unsigned (zipaligned) APK, like F-Droid builds it
#   ./scripts/android.sh keystore   create the release keystore if missing (never overwrites)
#   ./scripts/android.sh icons      regenerate the raster launcher/store icons from the PWA icons
#   ./scripts/android.sh shell      interactive shell in the build container (debugging)
#
# Environment:
#   HB_ANDROID_KEYS    keystore directory (default ~/.config/hummingbird/android), mounted read-only for
#                      signing. Holds release.jks and keystore.properties (passwords). Keep it out of the repo
#                      and back it up: losing it means existing installs cannot be updated.
#   HB_ANDROID_IMAGE   build image (default hb-android-build:<hash of client/deploy/android/Dockerfile>)
#   HB_ANDROID_GRADLE  named volume for the Gradle/Bun caches (default hb-android-gradle)
# versionName is <codename>-b<NN> and versionCode is <build>, both from client/apps/enddev/package.json.
set -Eeuo pipefail

USAGE="usage: ./scripts/android.sh [build|unsigned|keystore|icons|shell]"
ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
DOCKERFILE_DIR="$ROOT/client/deploy/android"
KEYS=${HB_ANDROID_KEYS:-${XDG_CONFIG_HOME:-$HOME/.config}/hummingbird/android}
VOLUME=${HB_ANDROID_GRADLE:-hb-android-gradle}
KEY_ALIAS=hummingbird-slave
UID_GID="$(id -u):$(id -g)"

die() {
  printf 'android.sh failed: %s\n' "$*" >&2
  exit 1
}

preflight() {
  command -v docker >/dev/null 2>&1 || die "docker not found"
  docker info >/dev/null 2>&1 || die "docker daemon is not reachable (docker info failed)"
  command -v sha256sum >/dev/null 2>&1 || die "sha256sum not found"
}

# Image tag follows the Dockerfile content, so editing it (e.g. a toolchain bump) builds a fresh image.
ensure_image() {
  if [[ -z ${HB_ANDROID_IMAGE:-} ]]; then
    HB_ANDROID_IMAGE="hb-android-build:$(cat "$DOCKERFILE_DIR/Dockerfile" | sha256sum | cut -c1-12)"
  fi
  if ! docker image inspect "$HB_ANDROID_IMAGE" >/dev/null 2>&1; then
    printf '$ docker build -t %s %s\n' "$HB_ANDROID_IMAGE" "$DOCKERFILE_DIR"
    docker build -t "$HB_ANDROID_IMAGE" "$DOCKERFILE_DIR"
  fi
}

# Named cache volume, writable by the host uid the container runs as.
ensure_volume() {
  docker volume inspect "$VOLUME" >/dev/null 2>&1 || docker volume create "$VOLUME" >/dev/null
  docker run --rm --user 0:0 -v "$VOLUME:/gradle" "$HB_ANDROID_IMAGE" \
    sh -c "chown $UID_GID /gradle && chmod 0755 /gradle"
}

# The host uid/gid usually has no entry in the image's /etc/passwd, and Node's os.userInfo() (used by the
# Capacitor CLI) throws ENOENT without one. Mount copies of the image's passwd/group with the caller added.
IDENTITY_DIR=
ensure_identity() {
  [[ -z $IDENTITY_DIR ]] || return 0
  IDENTITY_DIR=$(mktemp -d)
  trap 'rm -rf -- "$IDENTITY_DIR"' EXIT
  local uid=${UID_GID%%:*} gid=${UID_GID##*:}
  docker run --rm "$HB_ANDROID_IMAGE" cat /etc/passwd > "$IDENTITY_DIR/passwd"
  docker run --rm "$HB_ANDROID_IMAGE" cat /etc/group > "$IDENTITY_DIR/group"
  grep -q "^[^:]*:[^:]*:$uid:" "$IDENTITY_DIR/passwd" \
    || printf 'builder:x:%s:%s:builder:/tmp/home:/bin/bash\n' "$uid" "$gid" >> "$IDENTITY_DIR/passwd"
  grep -q "^[^:]*:[^:]*:$gid:" "$IDENTITY_DIR/group" \
    || printf 'builder:x:%s:\n' "$gid" >> "$IDENTITY_DIR/group"
  chmod 644 -- "$IDENTITY_DIR/passwd" "$IDENTITY_DIR/group"
}

# docker run with the repo at /src as the host user, so created files belong to the caller.
run() {
  local -a tty=()
  if [[ -t 0 && -t 1 ]]; then tty=(-it); fi
  ensure_identity
  docker run --rm "${tty[@]}" --name "hb-android-$$" \
    --user "$UID_GID" \
    -v "$IDENTITY_DIR/passwd:/etc/passwd:ro" \
    -v "$IDENTITY_DIR/group:/etc/group:ro" \
    -e HOME=/tmp/home \
    -v "$ROOT:/src" \
    -v "$VOLUME:/gradle" \
    -w /src \
    "$@"
}

random_password() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 48 | tr -d '/+=\n' | cut -c1-40
  else
    head -c 64 /dev/urandom | base64 | tr -d '/+=\n' | cut -c1-40
  fi
}

cmd_keystore() {
  local props="$KEYS/keystore.properties" jks="$KEYS/release.jks" password
  if [[ -e $jks ]]; then
    echo "keystore exists, not touching it: $jks"
    [[ -f $props ]] || die "$props is missing (the keystore password cannot be recovered from the keystore)"
    return 0
  fi
  [[ ! -e $props ]] || die "$props exists without $jks; refusing to guess. Move it away first."
  ensure_image
  mkdir -p -- "$KEYS"
  chmod 700 -- "$KEYS"
  password=$(random_password)
  [[ ${#password} -ge 32 ]] || die "could not generate a password"
  (
    umask 077
    printf 'storeFile=release.jks\nstorePassword=%s\nkeyAlias=%s\nkeyPassword=%s\n' \
      "$password" "$KEY_ALIAS" "$password" > "$props"
  )
  chmod 600 -- "$props"
  # The password goes in through the read-only mounted file and keytool's :env option, so it is neither on
  # a command line nor in the container's configuration (docker inspect).
  docker run --rm --name "hb-android-keytool-$$" --user "$UID_GID" -e HOME=/tmp/home \
    -v "$KEYS:/keys" "$HB_ANDROID_IMAGE" bash -c '
      set -euo pipefail
      HB_PASS=$(sed -n "s/^storePassword=//p" /keys/keystore.properties)
      export HB_PASS
      keytool -genkeypair -noprompt -keystore /keys/release.jks -storetype PKCS12 \
        -storepass:env HB_PASS -keypass:env HB_PASS -alias "$1" \
        -keyalg RSA -keysize 4096 -sigalg SHA256withRSA -validity 36500 \
        -dname "CN=Hummingbird Slave, O=Hummingbird" 2>&1 | grep -v -i "password" || true
      test -s /keys/release.jks
      keytool -list -keystore /keys/release.jks -storepass:env HB_PASS -alias "$1" -v \
        | sed -n "s/^[[:space:]]*SHA256: /certificate SHA-256: /p"
    ' keytool "$KEY_ALIAS" || { rm -f -- "$jks" "$props"; die "keytool failed"; }
  chmod 600 -- "$jks"
  echo "created $jks (alias $KEY_ALIAS) and $props"
  reminder
}

reminder() {
  cat <<EOF

REMINDER: back up $KEYS (release.jks + keystore.properties) somewhere safe and offline.
Without it, no update can ever be installed over APKs signed with this key.
EOF
}

cmd_build() {
  local mode=$1
  ensure_image
  ensure_volume
  if [[ $mode == signed ]]; then
    [[ -f $KEYS/release.jks && -f $KEYS/keystore.properties ]] \
      || die "no keystore in $KEYS (create one with: ./scripts/android.sh keystore, or set HB_ANDROID_KEYS)"
    run -v "$KEYS:/keys:ro" -e HB_KEYSTORE_PROPERTIES=/keys/keystore.properties \
      "$HB_ANDROID_IMAGE" client/deploy/android/build.sh signed
  else
    run "$HB_ANDROID_IMAGE" client/deploy/android/build.sh unsigned
  fi
}

main() {
  local cmd=${1:-build}
  (( $# <= 1 )) || die "$USAGE"
  preflight
  case $cmd in
    build) cmd_build signed ;;
    unsigned) cmd_build unsigned ;;
    keystore) cmd_keystore ;;
    icons)
      ensure_image
      run "$HB_ANDROID_IMAGE" client/deploy/android/icons.sh /src
      ;;
    shell)
      ensure_image
      ensure_volume
      run "$HB_ANDROID_IMAGE" bash
      ;;
    -h | --help) echo "$USAGE" ;;
    *) die "$USAGE" ;;
  esac
}

main "$@"
