#!/bin/sh
# The reel bank through the platform's own companion tool (base/tools/fm1_companion.py's client) against the
# simulator as an FM-1 over USB (bloom_host --serve): ls, put, ls, get, rm, ls. Run from app/ by run_tests.sh, after
# the simulator is built and build/host/used.flash made.
set -e
cd "$(dirname "$0")/.."
PY=python3; [ -x ../base/.venv/bin/python ] && PY=../base/.venv/bin/python
D=build/host/reels
mkdir -p $D
"$PY" tests/reels_check.py banks $D
FM1B_FLASH=build/host/used.flash "$PY" tests/reels_check.py serve $D
