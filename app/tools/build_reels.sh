#!/bin/sh
# SPDX-License-Identifier: MPL-2.0
# The Reels page's preview: dsp/tape.c and web/reels/preview.c compiled for the browser, as web/reels/tape.wasm (a build
# output, not kept in git). Needs Emscripten: emcc on the path, or the platform's toolchain (base/.toolchain/emsdk).
#   sh tools/build_reels.sh
# The flags are the host build's (tests/run_tests.sh): -ffp-contract=off, so the page computes the samples the FM-1 does.
set -e
cd "$(dirname "$0")/.."
if ! command -v emcc >/dev/null 2>&1; then
    [ -f ../base/.toolchain/emsdk/emsdk_env.sh ] || { echo "build_reels.sh: no emcc (install Emscripten, or the platform's toolchain)"; exit 1; }
    . ../base/.toolchain/emsdk/emsdk_env.sh >/dev/null 2>&1
fi
emcc -O2 -ffp-contract=off -Wall -Wextra -I../base/include -Idsp dsp/tape.c web/reels/preview.c \
    --no-entry -sSTANDALONE_WASM -sFILESYSTEM=0 -sINITIAL_MEMORY=4MB -sSTACK_SIZE=65536 -o web/reels/tape.wasm
echo "web/reels/tape.wasm: $(wc -c < web/reels/tape.wasm | tr -d ' ') B"
