#!/usr/bin/env bash
# Build the Android test APK on the remote build host.
# Usage: scripts/build-android.sh [git-ref] [--dev] [--install <adb-serial>]
# --dev builds the "Zarkey (Dev)" variant (APP_VARIANT=development) (com.zarrx.zarkey.dev), installable next to the normal app.
set -euo pipefail

HOST="${BUILD_HOST:?set BUILD_HOST to the ssh host that builds the app}"
IMAGE="android-rust-builder:node24.13-pnpm11.17-rust1.100.1"
PNPM_VERSION="11.21.0"

REF="HEAD"
SERIAL=""
VARIANT=""
SUFFIX=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dev)
      VARIANT="development"
      SUFFIX="-dev"
      shift
      ;;
    --install)
      SERIAL="${2:?--install needs an adb serial}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [git-ref] [--dev] [--install <adb-serial>]"
      exit 0
      ;;
    *)
      REF="$1"
      shift
      ;;
  esac
done

ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
SHA="$(git -C "$ROOT" rev-parse --short=7 "$REF")"
# +200: the repo history restarted at the public release; earlier builds went up to about 170,
# and Android refuses to install a lower versionCode over an installed app.
VERSION_CODE="$(( $(git -C "$ROOT" rev-list --count "$REF") + 200 ))"
STAMP="$(date +%Y%m%d-%H%M%S)"
REMOTE_DIR="builds/$STAMP"   # relative to the remote home
OUT_DIR="$ROOT/scratchpad/builds"
OUT_APK="$OUT_DIR/zarkey-$VERSION_CODE-$SHA$SUFFIX.apk"

cleanup() {
  # keep the script's own exit status; the cleanup must never change it
  local status=$?
  ssh "$HOST" "rm -rf \"\$HOME/$REMOTE_DIR\"" || true
  exit "$status"
}
trap cleanup EXIT

START=$SECONDS
echo "Building $REF ($SHA), versionCode $VERSION_CODE on $HOST"

ssh "$HOST" "mkdir -p \"\$HOME/$REMOTE_DIR/src\""
git -C "$ROOT" archive "$REF" | ssh "$HOST" "tar -x -C \"\$HOME/$REMOTE_DIR/src\""
# Firebase app config is not in git (open-source repo): copy the local, gitignored file.
GS="$ROOT/apps/mobile/google-services.json"
if [ ! -f "$GS" ]; then
  echo "Missing $GS (your Firebase app config; it is not in git)" >&2
  exit 1
fi
ssh "$HOST" "cat > \"\$HOME/$REMOTE_DIR/src/apps/mobile/google-services.json\"" < "$GS"

# Runs inside the container, in /work (the extracted source).
read -r -d '' INNER <<'EOF' || true
set -euo pipefail
cd /work
npm i -g "pnpm@${PNPM_VERSION}" >/dev/null
pnpm --version

# versionCode and versionName, in this build copy only
node -e '
const fs = require("fs");
const p = "apps/mobile/app.json";
const j = JSON.parse(fs.readFileSync(p, "utf8"));
j.expo.android.versionCode = Number(process.env.VERSION_CODE);
j.expo.version = j.expo.version + "-" + process.env.SHORT_SHA;
fs.writeFileSync(p, JSON.stringify(j, null, 2));
'

pnpm install --frozen-lockfile
pnpm native:build
cd apps/mobile
pnpm exec expo prebuild --platform android --clean --no-install
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --no-daemon
EOF

printf '%s\n' "$INNER" | ssh "$HOST" "cat > \"\$HOME/$REMOTE_DIR/inner.sh\""

# chown runs even when the build fails, so cleanup can delete the files
set +e
ssh "$HOST" "docker run --rm \
  -v \"\$HOME/$REMOTE_DIR/src\":/work \
  -v \"\$HOME/$REMOTE_DIR/inner.sh\":/inner.sh:ro \
  -v gradle-cache:/cache/gradle \
  -v pnpm-store:/cache/pnpm-store \
  -v cargo-cache:/opt/cargo/registry \
  -v cargo-target-arm64:/cargo-target \
  -e CARGO_TARGET_DIR=/cargo-target \
  -e PNPM_VERSION=$PNPM_VERSION \
  -e VERSION_CODE=$VERSION_CODE \
  -e SHORT_SHA=$SHA \
  -e APP_VARIANT=$VARIANT \
  $IMAGE bash -c 'bash /inner.sh; rc=\$?; chown -R $(ssh "$HOST" 'id -u'):$(ssh "$HOST" 'id -g') /work; exit \$rc'"
RC=$?
set -e
if [ "$RC" -ne 0 ]; then
  echo "Build failed (exit $RC)" >&2
  exit "$RC"
fi

mkdir -p "$OUT_DIR"
scp -q "$HOST:$REMOTE_DIR/src/apps/mobile/android/app/build/outputs/apk/release/app-release.apk" "$OUT_APK"
echo "APK: $OUT_APK ($(du -h "$OUT_APK" | cut -f1)), built in $((SECONDS - START))s"

if [ -n "$SERIAL" ]; then
  if ! adb -s "$SERIAL" install -r "$OUT_APK"; then
    echo "Install failed on $SERIAL" >&2
    exit 1
  fi
fi
