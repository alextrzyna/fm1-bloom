#!/bin/sh
# SPDX-License-Identifier: MPL-2.0
# The Reels page in a browser (tests/reels_page.mjs, Playwright): a light site served on this computer (web/reels/ as
# reels/, the browser emulator as emu/ beside it, the companion's client and fm1ports.js where tools/make_site.sh puts
# them, the fonts), the test run against it, the server stopped. Not in run_tests.sh (it needs Playwright and a
# browser); run the suite first, for the host's bank and render the preview is compared with, and build the emulator
# (source ../base/.toolchain/emsdk/emsdk_env.sh; ../base/.venv/bin/python ../base/tools/build.py . --web).
#   sh tests/reels_page.sh PLAYWRIGHT_DIR SHOTS_DIR
# PLAYWRIGHT_DIR: a folder with node_modules/playwright and its Chromium (npm install playwright && npx playwright install
# chromium-headless-shell); the test is copied there to run, so the repository holds no node_modules.
set -e
[ $# -eq 2 ] || { echo "usage: sh tests/reels_page.sh PLAYWRIGHT_DIR SHOTS_DIR"; exit 2; }
PW="$(cd "$1" && pwd)"
mkdir -p "$2"
SHOTS="$(cd "$2" && pwd)"
cd "$(dirname "$0")/.."
APP="$(pwd)"
for f in build/host/bank_f0.bank build/host/tape_bank_render.f32; do
    [ -f "$f" ] || { echo "reels_page.sh: no $f (run tests/run_tests.sh first)"; exit 1; }
done
[ -f build/emu/parts/port.js ] && [ -f build/emu/parts/data.js ] || { echo "reels_page.sh: no emulator with its port and data parts in build/emu (build it: tools/build.py . --web)"; exit 1; }
[ -f web/reels/tape.wasm ] || sh tools/build_reels.sh
T="$(mktemp -d)"
mkdir -p "$T/site/reels" "$T/site/companion" "$T/work"
cp web/reels/*.html web/reels/*.js web/reels/tape.wasm "$T/site/reels/"
cp -R build/emu "$T/site/emu"
cp ../base/web/companion/companion.js "$T/site/companion/"
cp ../base/web/fm1ports.js "$T/site/"
cp -R ../base/web/fonts "$T/site/fonts"
PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$T/site" >/dev/null 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null; rm -rf "$T"' EXIT
sleep 1
cp tests/reels_page.mjs "$PW/reels_page.mjs"
cd "$PW"
node reels_page.mjs "http://127.0.0.1:$PORT/reels/" "$SHOTS" "$APP/build/host/bank_f0.bank" "$APP/build/host/tape_bank_render.f32" "$T/work"
