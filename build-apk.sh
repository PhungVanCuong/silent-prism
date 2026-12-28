#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
echo "[1/3] Syncing extension assets..."
node "$ROOT/scripts/sync-to-android.mjs"

echo "[2/3] Checking Gradle..."
if ! command -v gradle >/dev/null 2>&1; then
  echo "Gradle is not installed locally. Run ./push-github.sh to build APK via GitHub Actions!"
  exit 1
fi

echo "[3/3] Building APK..."
cd "$ROOT/android-app"
gradle assembleRelease --no-daemon
mkdir -p "$ROOT/dist-apk"
cp app/build/outputs/apk/release/*.apk "$ROOT/dist-apk/wipe-gemini-latest.apk"
echo "Done: $ROOT/dist-apk/wipe-gemini-latest.apk"
