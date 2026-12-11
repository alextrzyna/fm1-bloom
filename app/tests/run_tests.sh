#!/bin/sh
# BLOOM's tests on this computer: the engine's unit tests, then the app in fm1-base's host simulator.
set -e
cd "$(dirname "$0")/.."
mkdir -p build/host
cc -O2 -ffp-contract=off -Wall -Wextra -I../base/include -Idsp tests/res_test.c dsp/res.c dsp/fx.c dsp/tape.c -lm -o build/host/res_test
build/host/res_test
PY=python3; [ -x ../base/.venv/bin/python ] && PY=../base/.venv/bin/python
"$PY" ../base/tools/build.py . --host >/dev/null 2>&1
# the app in the simulator: a script's last line, and no expectation failed
run() {
    mkdir -p "$2"
    build/host/bloom_host "tests/$1.txt" "$2" > "$2/log.txt" || true
    tail -1 "$2/log.txt"
    if grep -q FAIL "$2/log.txt"; then grep FAIL "$2/log.txt"; exit 1; fi
}
run basic build/host
run play build/host/play
python3 tests/play_check.py build/host/play
run seq build/host/seq
python3 tests/seq_check.py build/host/seq
run view build/host/view
run quiet build/host/quiet
