#!/usr/bin/env bash
# Release bundle for Hummingbird: builds the three images, saves them to images.tar, and packs them with a
# release compose file (image: instead of build:), the notices, the env template and an installer.
#
#   ./scripts/release.sh [--platform linux/amd64] [--out release]
#
# Needs docker (and buildx when --platform is given), tar, coreutils, sed/awk and sha256sum.
# Optional: jq (exact package.json parsing, sed fallback without it) and pigz (parallel gzip, gzip otherwise).
# Any failed step exits non-zero.
# Output: <out>/hummingbird-<version>.tar.gz and a .sha256 next to it (overwritten until the version is bumped).
# The archive holds a single hummingbird-<codename>/ folder (no build number), so every update extracts over
# the same deployment directory.
# Versions are <codename>@bNN from package.json; tags and file names use "-" instead of "@" (tags cannot contain "@").
set -Eeuo pipefail

USAGE="usage: ./scripts/release.sh [--platform linux/amd64] [--out release]"
ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)

PLATFORM=""
OUT="$ROOT/release"
STAGE=""      # staging dir (mktemp), removed on exit
PACKING=0     # set once tar starts; only then is a partial archive from this run removed
ARCHIVE=""
ARCHIVE_NAME=""
FOLDER=""

die() {
  printf 'release failed: %s\n' "$*" >&2
  exit 1
}

cleanup() {
  local rc=$? pids
  trap - EXIT
  pids=$(jobs -pr 2>/dev/null || true)
  if [[ -n $pids ]]; then kill $pids 2>/dev/null || true; fi
  if (( rc != 0 )) && (( PACKING )) && [[ -n $ARCHIVE ]]; then rm -f -- "$ARCHIVE"; fi
  if [[ -n $STAGE ]]; then rm -rf -- "$STAGE"; fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

parse_args() {
  local arg flag value has_eq
  while (( $# > 0 )); do
    arg=$1
    shift
    flag=$arg
    value=""
    has_eq=0
    if [[ $arg == *=* ]]; then
      flag=${arg%%=*}
      value=${arg#*=}
      has_eq=1
    fi
    case $flag in
      --help | -h)
        echo "$USAGE"
        exit 0
        ;;
      --platform | --out) ;;
      *) die "unknown argument: $arg"$'\n'"$USAGE" ;;
    esac
    if (( ! has_eq )); then
      value=""
      if (( $# > 0 )); then
        value=$1
        shift
      fi
    fi
    if [[ -z $value || $value == --* ]]; then die "$flag needs a value"$'\n'"$USAGE"; fi
    if [[ $flag == --platform ]]; then
      PLATFORM=$value
    else
      # Relative paths are relative to the caller's directory, as before the script changed directory.
      OUT=$(realpath -m -- "$value")
    fi
  done
}

preflight() {
  local c
  for c in tar sha256sum realpath mktemp nproc stat date cp awk sed; do
    command -v "$c" >/dev/null 2>&1 || die "$c not found"
  done
  command -v docker >/dev/null 2>&1 || die "docker not found"
  docker info >/dev/null 2>&1 || die "docker daemon is not reachable (docker info failed)"
  if [[ -n $PLATFORM ]]; then
    docker buildx version >/dev/null 2>&1 || die "--platform needs docker buildx"
  fi
}

# Same rule as the bump scripts: codename@bNN, build zero-padded to two digits. Result in READ_VERSION_RESULT.
read_version() {
  local rel=$1 file="$ROOT/$1" raw_codename raw_build build codename
  local re_codename='^"([a-z][a-z0-9-]*)"$'
  [[ -f $file ]] || die "$rel: not found"
  if command -v jq >/dev/null 2>&1; then
    jq -e . "$file" >/dev/null 2>&1 || die "$rel: invalid JSON"
    raw_codename=$(jq -c '.codename' "$file")
    raw_build=$(jq -c '.build' "$file")
    build=$(jq -r 'if (.build | type) == "number" and .build == (.build | floor) and .build >= 1 then (.build | floor | tostring) else empty end' "$file")
  else
    raw_codename=$(sed -n 's/.*"codename"[[:space:]]*:[[:space:]]*\("[^"]*"\).*/\1/p' "$file" | head -n 1)
    raw_build=$(sed -n 's/.*"build"[[:space:]]*:[[:space:]]*\([^,}[:space:]]*\).*/\1/p' "$file" | head -n 1)
    [[ -n $raw_codename ]] || raw_codename=null
    [[ -n $raw_build ]] || raw_build=null
    build=""
    if [[ $raw_build =~ ^[0-9]+$ ]] && (( 10#$raw_build >= 1 )); then build=$((10#$raw_build)); fi
  fi
  if [[ $raw_codename =~ $re_codename ]]; then
    codename=${BASH_REMATCH[1]}
  else
    die "$rel: invalid codename $raw_codename"
  fi
  [[ -n $build ]] || die "$rel: invalid build $raw_build"
  READ_VERSION_RESULT="$codename@b$(printf '%02d' "$build")"
}

tag_of() {
  printf '%s' "${1/@/-}"
}

is_blank() {
  [[ -z ${1//[[:space:]]/} ]]
}

# Sets INDENT to the number of leading whitespace characters of $1.
indent_of() {
  local lead=${1%%[![:space:]]*}
  INDENT=${#lead}
}

# Copies the root compose file, replacing each service's build: block with image: (line-based, so comments stay).
release_compose() {
  local src=$1 dst=$2 line rest service="" have_service=0 in_services=0 i end n ref name l
  local -a lines out
  local -A seen=()
  local re_services='^services:[[:space:]]*$'
  local re_key='^  ([A-Za-z0-9_-]+):[[:space:]]*$'
  local re_build='^([[:space:]]+)build:(.*)$'
  local re_image_build='^[[:space:]]+build:'

  out=(
    "# Release compose file, generated by scripts/release.sh from the repo's docker-compose.yml."
    "# Images come from images.tar (docker load -i images.tar). There are no build sections."
  )
  mapfile -t lines < "$src"
  n=${#lines[@]}
  for ((i = 0; i < n; i++)); do
    line=${lines[i]}
    if [[ $line =~ ^[A-Za-z] ]]; then
      if [[ $line =~ $re_services ]]; then in_services=1; else in_services=0; fi
    fi
    if (( in_services )) && [[ $line =~ $re_key ]]; then
      service=${BASH_REMATCH[1]}
      have_service=1
      seen[$service]=1
    fi
    if [[ $line =~ $re_build ]] && (( ${#BASH_REMATCH[1]} == 4 )) && (( have_service )); then
      rest=${BASH_REMATCH[2]}
      end=$((i + 1))
      if is_blank "$rest"; then
        while (( end < n )); do
          if ! is_blank "${lines[end]}"; then
            indent_of "${lines[end]}"
            (( INDENT > 4 )) || break
          fi
          end=$((end + 1))
        done
        while (( end - 1 > i )) && is_blank "${lines[end - 1]}"; do
          end=$((end - 1))
        done
      fi
      ref=${IMAGE_REF[$service]:-}
      [[ -n $ref ]] || die "compose service \"$service\" has no release image"
      out+=("    image: $ref")
      i=$((end - 1))
      continue
    fi
    out+=("$line")
  done
  for name in "${!seen[@]}"; do
    [[ -n ${IMAGE_REF[$name]:-} ]] || die "compose service \"$name\" has no release image"
  done
  for name in "${!IMAGE_REF[@]}"; do
    [[ -n ${seen[$name]:-} ]] || die "release image for \"$name\", but the compose file has no such service"
  done
  for l in "${out[@]}"; do
    if [[ $l =~ $re_image_build ]]; then die "generated compose file still contains build:"; fi
  done
  printf '%s\n' "${out[@]}" > "$dst"
}

# Builds image $1 (index into the SERVICES arrays) into BUILD_CMD.
build_cmd() {
  local i=$1
  local -a labels=(
    --label "org.opencontainers.image.title=${TITLES[i]}"
    --label "org.opencontainers.image.version=${IMAGE_VERSIONS[i]}"
  )
  if [[ ${SERVICES[i]} == client ]]; then
    labels+=(--label "dev.hummingbird.enddev.version=$enddevVersion")
  fi
  if [[ -n $PLATFORM ]]; then
    BUILD_CMD=(docker buildx build --platform "$PLATFORM" --load)
  else
    BUILD_CMD=(docker build)
  fi
  BUILD_CMD+=(-f "$ROOT/${DOCKERFILES[i]}" -t "${REFS[i]}" "${labels[@]}" "$ROOT/${CONTEXTS[i]}")
}

copy_file() {
  local from="$ROOT/$1" to="$BUNDLE/$2"
  [[ -f $from ]] || die "missing file: $1"
  cp -- "$from" "$to"
}

main() {
  parse_args "$@"
  preflight
  cd -- "$ROOT"

  local SERVICES=(hummingbird web client)
  local REPOS=(hummingbird-server hummingbird-web hummingbird-client)
  local TITLES=("Hummingbird server" "Hummingbird dashboard" "Hummingbird controller and enddev apps")
  local CONTEXTS=(server web client)
  local DOCKERFILES=(server/Dockerfile web/Dockerfile client/deploy/Dockerfile)
  local serverVersion webVersion controllerVersion enddevVersion built i ref name
  local -a pids=() logs=() COMPRESS=() IMAGE_VERSIONS=() REFS=()
  local -A IMAGE_REF=()
  BUILD_CMD=()

  read_version server/package.json; serverVersion=$READ_VERSION_RESULT
  read_version web/package.json; webVersion=$READ_VERSION_RESULT
  read_version client/apps/controller/package.json; controllerVersion=$READ_VERSION_RESULT
  read_version client/apps/enddev/package.json; enddevVersion=$READ_VERSION_RESULT

  # One project version for every component (scripts/version.sh keeps them in sync).
  if [[ $webVersion != "$serverVersion" || $controllerVersion != "$serverVersion" || $enddevVersion != "$serverVersion" ]]; then
    die "component versions differ (server $serverVersion, web $webVersion, controller $controllerVersion, enddev $enddevVersion). Run: scripts/version.sh set <codename>@b<NN>"
  fi

  IMAGE_VERSIONS=("$serverVersion" "$webVersion" "$controllerVersion")
  for i in 0 1 2; do
    REFS[i]="${REPOS[i]}:$(tag_of "${IMAGE_VERSIONS[i]}")"
    IMAGE_REF[${SERVICES[i]}]=${REFS[i]}
  done

  # Same version, same file name: rebuilding without a bump overwrites the previous bundle.
  # The folder inside the archive carries only the codename (hummingbird-<codename>/), so extracting a
  # newer build over an existing deployment updates it in place (.env and data/ are not in the bundle).
  FOLDER="hummingbird-${serverVersion%@*}"
  ARCHIVE_NAME="hummingbird-$(tag_of "$serverVersion").tar.gz"
  ARCHIVE="$OUT/$ARCHIVE_NAME"
  mkdir -p -- "$OUT"
  STAGE=$(mktemp -d "$OUT/.staging.XXXXXX")
  BUNDLE="$STAGE/$FOLDER"
  mkdir -p -- "$BUNDLE"

  if command -v pigz >/dev/null 2>&1; then COMPRESS=(pigz -p "$(nproc)"); else COMPRESS=(gzip -n); fi

  # Build the three images in parallel; each one logs to its own file in the staging dir.
  for i in 0 1 2; do
    build_cmd "$i"
    logs[i]="$STAGE/build-${SERVICES[i]}.log"
    printf '$ %s\n' "${BUILD_CMD[*]}"
    ("${BUILD_CMD[@]}") > "${logs[i]}" 2>&1 &
    pids[i]=$!
  done
  local failed=0
  for i in 0 1 2; do
    if wait "${pids[i]}"; then
      echo "built: ${REFS[i]}"
    else
      failed=1
      printf 'release failed: docker build failed for %s (log tail follows)\n' "${REFS[i]}" >&2
      tail -n 60 "${logs[i]}" >&2 || true
    fi
  done
  (( failed == 0 )) || die "image build failed"

  printf '$ docker save -o %s %s\n' "$BUNDLE/images.tar" "${REFS[*]}"
  docker save -o "$BUNDLE/images.tar" "${REFS[@]}"
  chmod 0644 "$BUNDLE/images.tar" # docker save writes 0600; the bundle must stay readable after extraction

  release_compose "$ROOT/docker-compose.yml" "$BUNDLE/docker-compose.yml"

  copy_file .env.example .env.example
  copy_file LICENSE LICENSE
  copy_file client/LICENSE LICENSE.client-AGPL-3.0
  copy_file client/THIRD_PARTY_NOTICES.md THIRD_PARTY_NOTICES.client.md
  copy_file server/LICENSE LICENSE.server-MIT
  copy_file server/vendor/buttplug/LICENSE LICENSE.buttplug-device-config
  copy_file server/vendor/README.md NOTICE.buttplug-device-config.md

  local git_describe="unknown (not a git checkout)" git_out
  if git_out=$(git -C "$ROOT" describe --always --dirty --tags 2>/dev/null); then git_describe=$git_out; fi
  built=$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)
  {
    echo "Hummingbird release bundle"
    printf 'server      %s\n' "$serverVersion"
    printf 'web         %s\n' "$webVersion"
    printf 'controller  %s\n' "$controllerVersion"
    printf 'enddev      %s\n' "$enddevVersion"
    printf 'git         %s\n' "$git_describe"
    printf 'built       %s\n' "$built"
    echo
    echo "images:"
    for ref in "${REFS[@]}"; do printf '  %s\n' "$ref"; done
  } > "$BUNDLE/VERSIONS"

  cat > "$BUNDLE/INSTALL.md" <<'EOF'
# Install Hummingbird

Needs Docker Engine with the Compose plugin (`docker compose`, v2.24 or newer).

1. Load the images. `./install.sh` does this and step 3, and refuses to run without `.env`.

   ```sh
   docker load -i images.tar
   ```

2. Create the configuration and edit it:

   ```sh
   cp .env.example .env
   ```

   - `ADMIN_TOKEN`: a long random string. Leave it unset to get a random one, logged at startup.
   - `PORT` (default `8080`) and `CLIENT_PORT` (default `8090`): free loopback ports for the outer proxy. For a LAN test without a domain, see "LAN test" below.
   - `CONTROLLER_HOST` and `ENDDEV_HOST`: the public hostnames of the controller and enddev apps. The defaults are localhost names.
   - `CONTROLLER_APP_URL` and `ENDDEV_APP_URL`: `https://<CONTROLLER_HOST>` and `https://<ENDDEV_HOST>`, so the dashboard shows QR codes and open links.

3. Start the stack. No build happens here; the images come from step 1.

   ```sh
   docker compose up -d
   docker compose ps           # wait until hummingbird and client are healthy
   docker compose logs -f      # shows the generated ADMIN_TOKEN if you did not set one
   ```

Data lives in `./data` in this directory (bind mount, no Docker volume): back it up by copying the folder, and keep it when upgrading. `install.sh` creates it and, when run as root, gives it to uid 1000 (the API container's user). Without root, run `mkdir -p data && sudo chown 1000:1000 data` yourself, or set `PUID`/`PGID` in `.env` to your own uid/gid.

## Outer TLS proxy

Terminate TLS in front of both loopback ports, with WebSocket upgrades enabled on both:

- the dashboard/API hostname → `127.0.0.1:<PORT>`
- `CONTROLLER_HOST` and `ENDDEV_HOST` → `127.0.0.1:<CLIENT_PORT>`

Keep the `Host` header as received: the client edge picks the app by it. For nginx, each `location` needs `proxy_http_version 1.1`, `proxy_set_header Upgrade $http_upgrade`, `proxy_set_header Connection "upgrade"` and `proxy_set_header Host $host`. Caddy only needs `reverse_proxy 127.0.0.1:<PORT>` (or `<CLIENT_PORT>`), since it handles upgrades itself.

Controllers connect to `wss://<dashboard host>/control/<controllerKey>`, and end devices to `wss://<dashboard host>/device/<deviceKey>`.

## LAN test (no domain, plain HTTP)

Set these in `.env`, with `<ip>` being the server's LAN address:

```sh
BIND_ADDRESS=0.0.0.0
PORT=8080
CONTROLLER_PORT=8091
ENDDEV_PORT=8092
CONTROLLER_APP_URL=http://<ip>:8091
ENDDEV_APP_URL=http://<ip>:8092
```

Then open the dashboard at `http://<ip>:8080`, the controller at `http://<ip>:8091` and the bridge at `http://<ip>:8092`. Anyone on the network can reach these ports, so set a strong `ADMIN_TOKEN`.

Browsers only allow Web Bluetooth, the camera (QR scanning), service workers and app install on HTTPS or localhost. In Chrome (desktop or Android) on each test device, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, enter `http://<ip>:8080,http://<ip>:8091,http://<ip>:8092`, enable it and relaunch. Desktop Linux also needs `chrome://flags/#enable-experimental-web-platform-features` for Bluetooth.
EOF

  cat > "$BUNDLE/install.sh" <<'EOF'
#!/bin/sh
# Loads the Hummingbird images from images.tar and starts the stack. Run it from this directory.
set -eu

cd "$(dirname "$0")"

if [ ! -f .env ]; then
  echo "error: .env not found. Run: cp .env.example .env, then edit it (see INSTALL.md)." >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "error: docker not found" >&2
  exit 1
fi

# The database lives in ./data (bind mount). The API container runs as PUID:PGID (default 1000:1000).
uid=$(sed -n 's/^PUID=//p' .env | tail -n 1)
gid=$(sed -n 's/^PGID=//p' .env | tail -n 1)
uid=${uid:-1000}
gid=${gid:-1000}
mkdir -p data
if [ "$(id -u)" = 0 ]; then
  chown "$uid:$gid" data
elif [ "$(stat -c %u data)" != "$uid" ]; then
  echo "error: ./data must be owned by uid $uid. Run: sudo chown $uid:$gid data (or set PUID/PGID in .env)." >&2
  exit 1
fi

docker load -i images.tar
docker compose up -d
docker compose ps
EOF
  chmod 0755 "$BUNDLE/install.sh"

  PACKING=1
  printf '$ tar -cf - -C %s %s | %s\n' "$STAGE" "$FOLDER" "${COMPRESS[*]}"
  tar -cf - -C "$STAGE" "$FOLDER" | "${COMPRESS[@]}" > "$ARCHIVE"

  (cd -- "$OUT" && sha256sum -- "$ARCHIVE_NAME" > "$ARCHIVE_NAME.sha256")
  local digest _
  read -r digest _ < "$ARCHIVE.sha256"
  local size mib
  size=$(stat -c %s -- "$ARCHIVE")
  mib=$(awk -v s="$size" 'BEGIN { printf "%.1f", s / 1024 / 1024 }')
  echo "release: $ARCHIVE ($mib MiB)"
  echo "sha256:  $digest"
  echo "checksum: $ARCHIVE.sha256"
}

main "$@"
