#!/usr/bin/env bash
# Copy the throwaway test keys into the debug app's private files dir over adb.
# Never bundle these into the app. Only paths live in this script, no secrets.
#
# Usage: scripts/push-test-keys.sh [adb-serial]
set -euo pipefail

PKG="${APP_PACKAGE:-com.zarrx.zarkey}"   # set APP_PACKAGE=com.zarrx.zarkey.dev for the dev app
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)/scratchpad/test-store"
ADB=(adb)
if [ $# -ge 1 ]; then
  ADB=(adb -s "$1")
fi

push() {
  local src="$1" dest="$2"
  "${ADB[@]}" shell "run-as $PKG sh -c 'cat > files/test/$dest && chmod 600 files/test/$dest'" <"$src"
}

"${ADB[@]}" shell "run-as $PKG mkdir -p files/test"
push "$SRC_DIR/deploy_key" deploy_key
push "$SRC_DIR/test-secret-key.asc" secret-key.asc
"${ADB[@]}" shell "run-as $PKG ls -l files/test"
