#!/usr/bin/env bash
# Build a signed Android release (APK or AAB) with `eas build --local` on the remote build host.
# EAS downloads the release keystore stored for com.zarrx.zarkey in @zarrxs-team/zarkey.
# Usage: scripts/build-android-eas.sh [git-ref] [--profile production-apk|production] [--install <adb-serial>]
# production-apk (default) builds an APK, production builds an AAB.
# The Expo token is read on the build host from ~/.config/expo/token (owner-only file).
set -euo pipefail

HOST="${BUILD_HOST:?set BUILD_HOST to the ssh host that builds the app}"
IMAGE="android-rust-builder:node24.13-pnpm11.17-rust1.100.1"
PNPM_VERSION="11.21.0"
TOKEN_FILE=".config/expo/token"   # relative to the remote home

REF="HEAD"
SERIAL=""
PROFILE="production-apk"
while [ $# -gt 0 ]; do
  case "$1" in
    --profile)
      PROFILE="${2:?--profile needs production-apk or production}"
      shift 2
      ;;
    --install)
      SERIAL="${2:?--install needs an adb serial}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [git-ref] [--profile production-apk|production] [--install <adb-serial>]"
      exit 0
      ;;
    *)
      REF="$1"
      shift
      ;;
  esac
done

case "$PROFILE" in
  production-apk) EXT="apk" ;;
  production) EXT="aab" ;;
  *)
    echo "Unknown profile '$PROFILE' (use production-apk or production)" >&2
    exit 1
    ;;
esac

ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
SHA="$(git -C "$ROOT" rev-parse --short=7 "$REF")"
STAMP="$(date +%Y%m%d-%H%M%S)"
REMOTE_DIR="builds/$STAMP"   # relative to the remote home
OUT_DIR="$ROOT/scratchpad/builds"
OUT_NAME="zarkey-$SHA-$PROFILE.$EXT"
OUT_FILE="$OUT_DIR/$OUT_NAME"

cleanup() {
  # keep the script's own exit status; the cleanup must never change it
  local status=$?
  ssh "$HOST" "rm -rf \"\$HOME/$REMOTE_DIR\"" || true
  exit "$status"
}
trap cleanup EXIT

START=$SECONDS
echo "Building $REF ($SHA), profile $PROFILE on $HOST"

if ! ssh "$HOST" "test -s \"\$HOME/$TOKEN_FILE\""; then
  echo "Missing or empty ~/$TOKEN_FILE on $HOST. Create it with your Expo access token (chmod 600)." >&2
  exit 1
fi

ssh "$HOST" "mkdir -p \"\$HOME/$REMOTE_DIR/src\" \"\$HOME/$REMOTE_DIR/out\""
git -C "$ROOT" archive "$REF" | ssh "$HOST" "tar -x -C \"\$HOME/$REMOTE_DIR/src\""

# Runs inside the container. The source is in /work, the finished file goes to /out.
read -r -d '' INNER <<'EOF' || true
set -euo pipefail
cd /work
npm i -g "pnpm@${PNPM_VERSION}" >/dev/null
pnpm --version

cd apps/mobile
npx --yes eas-cli@latest build --local --platform android \
  --profile "$PROFILE" --non-interactive --output "/out/$OUT_NAME"
EOF

printf '%s\n' "$INNER" | ssh "$HOST" "cat > \"\$HOME/$REMOTE_DIR/inner.sh\""

# chown runs even when the build fails, so cleanup can delete the files
# The token comes from the remote file into the container environment only.
set +e
ssh "$HOST" "EXPO_TOKEN=\"\$(cat \"\$HOME/$TOKEN_FILE\")\" docker run --rm \
  -v \"\$HOME/$REMOTE_DIR/src\":/work \
  -v \"\$HOME/$REMOTE_DIR/out\":/out \
  -v \"\$HOME/$REMOTE_DIR/inner.sh\":/inner.sh:ro \
  -v gradle-cache:/cache/gradle \
  -v pnpm-store:/cache/pnpm-store \
  -v cargo-cache:/opt/cargo/registry \
  -v cargo-target-arm64:/cargo-target \
  -e CARGO_TARGET_DIR=/cargo-target \
  -e PNPM_VERSION=$PNPM_VERSION \
  -e GIT_COMMIT=$SHA \
  -e PROFILE=$PROFILE \
  -e OUT_NAME=$OUT_NAME \
  -e EAS_NO_VCS=1 \
  -e EAS_LOCAL_BUILD_WORKINGDIR=/work/.eas-build \
  -e EXPO_TOKEN \
  $IMAGE bash -c 'bash /inner.sh; rc=\$?; chown -R $(ssh "$HOST" 'id -u'):$(ssh "$HOST" 'id -g') /work /out; exit \$rc'"
RC=$?
set -e
if [ "$RC" -ne 0 ]; then
  echo "Build failed (exit $RC)" >&2
  exit "$RC"
fi

mkdir -p "$OUT_DIR"
scp -q "$HOST:$REMOTE_DIR/out/$OUT_NAME" "$OUT_FILE"
echo "Build: $OUT_FILE ($(du -h "$OUT_FILE" | cut -f1)), built in $((SECONDS - START))s"

# Register the build on expo.dev (runs on this machine, uses your local EAS login)
STATUS=0
if (cd "$ROOT/apps/mobile" && npx --yes eas-cli@latest upload -p android --build-path "$OUT_FILE" --non-interactive); then
  echo "Registered: https://expo.dev/accounts/zarrxs-team/projects/zarkey/builds"
else
  echo "Upload to expo.dev failed; the file is still at $OUT_FILE" >&2
  STATUS=1
fi

if [ -n "$SERIAL" ] && [ "$EXT" = "apk" ]; then
  if ! adb -s "$SERIAL" install -r "$OUT_FILE"; then
    echo "Install failed on $SERIAL" >&2
    exit 1
  fi
elif [ -n "$SERIAL" ]; then
  echo "Skipping install: $EXT cannot be installed directly" >&2
fi

exit "$STATUS"
