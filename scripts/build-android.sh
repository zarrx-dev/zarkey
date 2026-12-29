#!/usr/bin/env bash
# Build the Android test APK (or a release app bundle) on the remote build host.
# Usage: scripts/build-android.sh [git-ref] [--dev] [--aab] [--install <adb-serial>]
# --dev builds the "Zarkey (Dev)" variant (APP_VARIANT=development) (com.zarrx.zarkey.dev), installable next to the normal app.
# --aab builds the release app bundle (bundleRelease) instead of the APK. It is not signed with a
#   release key here, and cannot be combined with --install.
set -euo pipefail

HOST="${BUILD_HOST:?set BUILD_HOST to the ssh host that builds the app}"
IMAGE="android-rust-builder:node24.13-pnpm11.17-rust1.100.1"
PNPM_VERSION="11.21.0"

REF="HEAD"
SERIAL=""
VARIANT=""
SUFFIX=""
AAB=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dev)
      VARIANT="development"
      SUFFIX="-dev"
      shift
      ;;
    --aab)
      AAB=1
      shift
      ;;
    --install)
      SERIAL="${2:?--install needs an adb serial}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [git-ref] [--dev] [--aab] [--install <adb-serial>]"
      exit 0
      ;;
    *)
      REF="$1"
      shift
      ;;
  esac
done

if [ "$AAB" = 1 ] && [ -n "$SERIAL" ]; then
  echo "--aab cannot be combined with --install: an app bundle cannot be installed with adb" >&2
  exit 2
fi

ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
SHA="$(git -C "$ROOT" rev-parse --short=7 "$REF")"
STAMP="$(date +%Y%m%d-%H%M%S)"
REMOTE_DIR="builds/$STAMP"   # relative to the remote home
OUT_DIR="$ROOT/scratchpad/builds"
if [ "$AAB" = 1 ]; then
  GRADLE_TASK="bundleRelease"
  BUILD_OUTPUT="bundle/release/app-release.aab"
  OUT_FILE="$OUT_DIR/zarkey-$SHA$SUFFIX.aab"
else
  GRADLE_TASK="assembleRelease"
  BUILD_OUTPUT="apk/release/app-release.apk"
  OUT_FILE="$OUT_DIR/zarkey-$SHA$SUFFIX.apk"
fi

cleanup() {
  # keep the script's own exit status; the cleanup must never change it
  local status=$?
  ssh "$HOST" "rm -rf \"\$HOME/$REMOTE_DIR\"" || true
  exit "$status"
}
trap cleanup EXIT

START=$SECONDS
echo "Building $REF ($SHA) on $HOST"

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

pnpm install --frozen-lockfile
pnpm native:build
cd apps/mobile
pnpm exec expo prebuild --platform android --clean --no-install
# The licences screen shows what this build holds; a failure stops the build.
node ../../scripts/licences/app.mjs
cd android
./gradlew "$GRADLE_TASK" -PreactNativeArchitectures=arm64-v8a --no-daemon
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
  -e GIT_COMMIT=$SHA \
  -e APP_VARIANT=$VARIANT \
  -e GRADLE_TASK=$GRADLE_TASK \
  $IMAGE bash -c 'bash /inner.sh; rc=\$?; chown -R $(ssh "$HOST" 'id -u'):$(ssh "$HOST" 'id -g') /work; exit \$rc'"
RC=$?
set -e
if [ "$RC" -ne 0 ]; then
  echo "Build failed (exit $RC)" >&2
  exit "$RC"
fi

mkdir -p "$OUT_DIR"
scp -q "$HOST:$REMOTE_DIR/src/apps/mobile/android/app/build/outputs/$BUILD_OUTPUT" "$OUT_FILE"
echo "Built: $OUT_FILE ($(du -h "$OUT_FILE" | cut -f1)), in $((SECONDS - START))s"

if [ -n "$SERIAL" ]; then
  if ! adb -s "$SERIAL" install -r "$OUT_FILE"; then
    echo "Install failed on $SERIAL" >&2
    exit 1
  fi
fi
