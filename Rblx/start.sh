#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="/Rblx"
DISPLAY_NUM=":99"
PROFILE_DIR="${BASE_DIR}/roblox-profile"
EXT_DIR="${BASE_DIR}/roblox-blocker"

mkdir -p "${PROFILE_DIR}"

cleanup() {
  if [[ -n "${CHROME_PID:-}" ]]; then kill "${CHROME_PID}" 2>/dev/null || true; fi
  if [[ -n "${XVFB_PID:-}" ]]; then kill "${XVFB_PID}" 2>/dev/null || true; fi
}
trap cleanup EXIT INT TERM

Xvfb "${DISPLAY_NUM}" -screen 0 1280x720x24 &
XVFB_PID=$!
sleep 1

DISPLAY="${DISPLAY_NUM}" google-chrome \
  --user-data-dir="${PROFILE_DIR}" \
  --load-extension="${EXT_DIR}" \
  --disable-extensions-except="${EXT_DIR}" \
  --window-size=1280,720 \
  --window-position=0,0 \
  --app="https://roblox.com" \
  --no-first-run \
  --no-default-browser-check &
CHROME_PID=$!

wait "${CHROME_PID}"
