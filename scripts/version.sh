#!/usr/bin/env bash
# One project version (<codename>@b<NN>) for the server, dashboard, controller and bridge.
# It is stored in the "codename" and "build" fields of each component's package.json, because every
# Docker build context only sees its own directory. This script keeps the four copies identical.
#
#   scripts/version.sh                 print the version (fails if the components disagree)
#   scripts/version.sh bump            next build:            sharon@b04 -> sharon@b05
#   scripts/version.sh bump <codename> new codename, build 1: sharon@b05 -> lumina@b01
#   scripts/version.sh set <codename>@b<NN>
set -Eeuo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
FILES=(server/package.json web/package.json client/apps/controller/package.json client/apps/enddev/package.json)
CODENAME_PATTERN='^[a-z][a-z0-9-]*$'

die() { echo "error: $*" >&2; exit 1; }

read_field() { # file field -> value (codename string or build number)
  sed -n -E "s/^  \"$2\": \"?([^\",]*)\"?,?$/\1/p" "$ROOT/$1" | head -n 1
}

format() { printf '%s@b%02d' "$1" "$2"; }

current() {
  local file codename build version first=""
  for file in "${FILES[@]}"; do
    codename=$(read_field "$file" codename)
    build=$(read_field "$file" build)
    [[ $codename =~ $CODENAME_PATTERN ]] || die "$file: invalid codename '$codename'"
    [[ $build =~ ^[1-9][0-9]*$ ]] || die "$file: invalid build '$build'"
    version=$(format "$codename" "$build")
    if [[ -z $first ]]; then first=$version
    elif [[ $version != "$first" ]]; then
      die "components disagree ($file is $version, ${FILES[0]} is $first). Run: scripts/version.sh set <codename>@b<NN>"
    fi
  done
  printf '%s\n' "$first"
}

write() { # codename build
  local file
  for file in "${FILES[@]}"; do
    grep -q '^  "codename": ' "$ROOT/$file" || die "$file has no codename field"
    grep -q '^  "build": ' "$ROOT/$file" || die "$file has no build field"
    sed -i -E "s/^  \"codename\": \"[^\"]*\",/  \"codename\": \"$1\",/; s/^  \"build\": [0-9]+,/  \"build\": $2,/" "$ROOT/$file"
  done
}

case "${1:-}" in
  "")
    current
    ;;
  bump)
    old=$(current)
    codename=${old%@b*}
    build=$((10#${old##*@b}))
    if [[ -n ${2:-} ]]; then
      [[ $2 =~ $CODENAME_PATTERN ]] || die "invalid codename '$2'"
      [[ $2 != "$codename" ]] || die "already on '$codename'; use 'bump' without a codename"
      codename=$2; build=1
    else
      build=$((build + 1))
    fi
    write "$codename" "$build"
    echo "$old -> $(current)"
    ;;
  set)
    [[ ${2:-} =~ ^([a-z][a-z0-9-]*)@b([0-9]+)$ ]] || die "usage: scripts/version.sh set <codename>@b<NN>"
    codename=${BASH_REMATCH[1]}; build=$((10#${BASH_REMATCH[2]}))
    (( build > 0 )) || die "build must be positive"
    write "$codename" "$build"
    echo "version: $(current)"
    ;;
  *)
    die "usage: scripts/version.sh [bump [codename] | set <codename>@b<NN>]"
    ;;
esac
