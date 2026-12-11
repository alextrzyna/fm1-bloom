#!/bin/sh
# BLOOM's tests on this computer: the engine's unit tests, then the app in fm1-base's host simulator.
set -e
cd "$(dirname "$0")/.."
mkdir -p build/host
cc -O2 -ffp-contract=off -Wall -Wextra -I../base/include -Idsp tests/res_test.c dsp/res.c dsp/fx.c dsp/tape.c -lm -o build/host/res_test
build/host/res_test
PY=python3; [ -x ../base/.venv/bin/python ] && PY=../base/.venv/bin/python
"$PY" ../base/tools/build.py . --host >/dev/null 2>&1
build/host/bloom_host tests/basic.txt build/host | tail -1
mkdir -p build/host/play
build/host/bloom_host tests/play.txt build/host/play | tail -1
python3 tests/play_check.py build/host/play
mkdir -p build/host/seq
build/host/bloom_host tests/seq.txt build/host/seq | tail -1
python3 tests/seq_check.py build/host/seq
mkdir -p build/host/view
build/host/bloom_host tests/view.txt build/host/view > build/host/view/log.txt || true
tail -1 build/host/view/log.txt
! grep -q FAIL build/host/view/log.txt
