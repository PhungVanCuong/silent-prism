#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
echo "=== WIPE GEMINI — SYNC ANDROID & PUSH GITHUB ==="

echo "[1/4] Syncing extension assets to android-app..."
node scripts/sync-to-android.mjs

echo "[2/4] Scanning for leaked API keys (AIza / AQ.)..."
LEAKS=$(git ls-files -o -m --exclude-standard | grep -vE '\.(png|jpg|jpeg|woff2|apk|zip|keystore|jks)$' | xargs -r grep -En '(AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_-]{18,})' || true)
if [ -n "$LEAKS" ]; then
  echo "ERROR: Possible API key detected before commit:"
  echo "$LEAKS"
  exit 1
fi
echo "OK — No API key leaks found."

MSG="${1:-feat: update Wipe Gemini Android app & CI/CD APK release}"
echo "[3/4] Committing changes..."
git add .
git commit -m "$MSG" || echo "No new changes to commit."

echo "[4/4] Pushing to origin main..."
git push origin main

echo ""
echo "GitHub Actions : https://github.com/PhungVanCuong/silent-prism/actions"
echo "GitHub Releases: https://github.com/PhungVanCuong/silent-prism/releases"
