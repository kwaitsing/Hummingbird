#!/usr/bin/env bash
# Regenerates the raster Android icons from the PWA icons. Runs inside the build image (ImageMagick):
#
#   ./scripts/android.sh icons
#
# Android 8+ uses the vector adaptive icon (res/drawable/ic_launcher_foreground.xml on #6750A4); these PNGs
# are the legacy launcher icons for Android 7.x, the splash icon, and the F-Droid/fastlane store icon.
# Sources: client/apps/enddev/public/icon-512.png (rounded square) and icon-maskable-512.png (full bleed).
set -euo pipefail

ROOT=${1:-$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd -P)}
PUB="$ROOT/client/apps/enddev/public"
RES="$ROOT/client/apps/enddev/android/app/src/main/res"
FASTLANE="$ROOT/fastlane/metadata/android/en-US/images"

command -v convert >/dev/null || { echo "ImageMagick (convert) not found" >&2; exit 1; }
[[ -f $PUB/icon-512.png && -f $PUB/icon-maskable-512.png ]] || { echo "PWA icons not found in $PUB" >&2; exit 1; }

STRIP=(-strip -define png:exclude-chunks=date,time)

declare -A SIZE=([mdpi]=48 [hdpi]=72 [xhdpi]=96 [xxhdpi]=144 [xxxhdpi]=192)
for d in "${!SIZE[@]}"; do
  s=${SIZE[$d]}
  mkdir -p "$RES/mipmap-$d"
  convert "$PUB/icon-512.png" -filter Lanczos -resize "${s}x${s}" "${STRIP[@]}" "$RES/mipmap-$d/ic_launcher.png"
  # Round legacy icon: the full-bleed maskable icon cut to a circle.
  convert "$PUB/icon-maskable-512.png" -filter Lanczos -resize "${s}x${s}" \
    \( -size "${s}x${s}" xc:none -fill white -draw "circle $((s / 2)),$((s / 2)) $((s / 2)),0" \) \
    -compose DstIn -composite "${STRIP[@]}" "$RES/mipmap-$d/ic_launcher_round.png"
done

mkdir -p "$RES/drawable-nodpi" "$FASTLANE"
convert "$PUB/icon-512.png" -filter Lanczos -resize 288x288 "${STRIP[@]}" "$RES/drawable-nodpi/splash_icon.png"
convert "$PUB/icon-512.png" "${STRIP[@]}" "$FASTLANE/icon.png"
echo "icons written to $RES and $FASTLANE"
