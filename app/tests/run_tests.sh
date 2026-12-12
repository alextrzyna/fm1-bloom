#!/bin/sh
# BLOOM's tests on this computer: the engine's unit tests, then the app in fm1-base's host simulator.
set -e
cd "$(dirname "$0")/.."
mkdir -p build/host
cc -O2 -ffp-contract=off -Wall -Wextra -I../base/include -Idsp tests/res_test.c dsp/res.c dsp/fx.c dsp/tape.c -lm -o build/host/res_test
build/host/res_test
# the packed reels: the firmware's unpacker against the packer's own, over every sample
python3 tools/tapepack.py --unpack reels.inc build/host/reels.bin
cc -O2 -Wall -I../base/include -Idsp tests/tape_pack.c -o build/host/tape_pack
build/host/tape_pack build/host/reels.bin
# the reel bank's reference (tools/reelbank.py): the packer's shift, a bank built and checked, every rule that makes no bank
# (the fixtures for the JavaScript need numpy: the project's python if it has it, else uv's, else the tests that need it are
# skipped; with BLOOM_STRICT=1, as the release's workflow sets, a test skipped for want of numpy or Node 22 fails instead)
PYN=
if [ -x ../base/.venv/bin/python ] && ../base/.venv/bin/python -c "import numpy" 2>/dev/null; then PYN=../base/.venv/bin/python
elif command -v uv >/dev/null 2>&1 && uv run -q --with numpy python -c "import numpy" 2>/dev/null; then PYN="uv run -q --with numpy python"; fi
${PYN:-python3} tests/reelbank_test.py
# TAPE reading a bank: banks made by the reference (film 0 as it is, at half and a third its rate, at 4 bits; one per
# rule of no bank), read by dsp/tape.c
B=build/host
python3 tools/reelbank.py film 0 $B/bank_f0.bank >/dev/null
python3 tools/reelbank.py film 0 $B/bank_f0r2.bank --rate 2 >/dev/null
python3 tools/reelbank.py film 0 $B/bank_f0s4.bank --shift 4 --expect $B/bank_f0s4.mu >/dev/null
python3 tools/reelbank.py film 0 $B/bank_f0r3end.bank --rate 3 --run-end >/dev/null
RULES=$(python3 -c "import sys; sys.path.insert(0, 'tools'); import reelbank; print(' '.join(reelbank.RULES))")
for r in $RULES; do python3 tools/reelbank.py break $B/bank_f0.bank $B/bank_break_$r.bank $r; done
for k in hostile alike crowded; do python3 tools/reelbank.py crafted $k $B/bank_$k.bank; done
# the page's packer (web/reels/bank.js): the reference's bytes from the JavaScript, and its checker against the broken banks
if command -v node >/dev/null 2>&1 && node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' && [ -n "$PYN" ]; then
    $PYN tools/reelbank.py fixtures $B/js
    node tests/bank_js_test.mjs $B/js $B > $B/js/log.txt || { grep FAIL $B/js/log.txt; exit 1; }
    tail -1 $B/js/log.txt
elif [ "${BLOOM_STRICT:-}" = 1 ]; then
    echo "FAIL bank_js_test: not run (needs node 22 or later, and numpy for the fixtures; BLOOM_STRICT=1)"
    exit 1
else
    echo "bank_js_test: skipped (needs node 22 or later, and numpy for the fixtures)"
fi
cc -O2 -ffp-contract=off -Wall -Wextra -I../base/include -Idsp tests/tape_bank.c -lm -o $B/tape_bank
$B/tape_bank $B $RULES
PY=python3; [ -x ../base/.venv/bin/python ] && PY=../base/.venv/bin/python
"$PY" ../base/tools/build.py . --host >/dev/null 2>&1
# the app in the simulator: a script's last line, and no expectation failed
run() {
    mkdir -p "$2"
    build/host/bloom_host "tests/$1.txt" "$2" > "$2/log.txt" || true
    tail -1 "$2/log.txt"
    if grep -q FAIL "$2/log.txt"; then grep FAIL "$2/log.txt"; exit 1; fi
}
rm -f build/host/demo/demo_end.flash build/host/locks/locks_save_end.flash build/host/locks/project_clear_end.flash \
    build/host/migrate/migrate_end.flash             # (dumps the reel tests read at the end: never an earlier run's)
# the first run (an empty flash: the demo, PRESS PLAY) has tests of its own; every other test starts as a device that
# has been used (the flash the first of them leaves: the demo left, nothing else saved)
run first_run build/host/first
mv used.flash build/host/used.flash
run first_run_edit build/host/first
export FM1B_FLASH=build/host/used.flash
run basic build/host
run play build/host/play
python3 tests/play_check.py build/host/play
run seq build/host/seq
python3 tests/seq_check.py build/host/seq
run view build/host/view
run quiet build/host/quiet
mkdir -p build/host/migrate
gunzip -c tests/saved-by-0.4.1.flash.gz > build/host/migrate/saved-by-0.4.1.flash
run migrate build/host/migrate
run tape build/host/tape
python3 tests/tape_check.py build/host/tape
run reels_places build/host/places
run tape_knobs build/host/tapeknobs
python3 tests/tape_check.py build/host/places places
run mix build/host/mix
run mix_pan build/host/mix
python3 tests/mix_check.py build/host/mix
run locks build/host/locks
run locks_save build/host/locks
mkdir -p build/host/locks05
gunzip -c tests/saved-by-0.5.flash.gz > build/host/locks05/saved-by-0.5.flash
run locks_load05 build/host/locks05
run locks_sound_a build/host/locks
run locks_sound_b build/host/locks
run locks_sound_c build/host/locks
run locks_kit_a build/host/locks
run locks_kit_b build/host/locks
run locks_tape_a build/host/locks
run locks_tape_b build/host/locks
run locks_swap_a build/host/locks
run locks_swap_b build/host/locks
run project_clear build/host/locks
run locks_swap_mix build/host/locks
run locks_stale build/host/locks
run locks_tape_rev build/host/locks
run locks_demo build/host/locks
run locks_kitspace build/host/locks
run locks_view build/host/locks
"$PY" tests/locks_view_check.py build/host/locks
python3 tests/locks_check.py build/host/locks
run leave build/host/leave
"$PY" tests/leave_check.py build/host/leave/leave.png
run follow build/host/follow
run pagefollow build/host/pagefollow
run demo build/host/demo
# the reel bank over USB (app.h APP_FILES): the windows erased in the flash every test starts from; the platform's own
# tool against the simulator; a script of the companion's frames (reels_check.py --frames), then its renders and dumps
# (and as four of the tests that write the most leave it, demo, locks_save, project_clear and migrate: each test starts
# from used.flash, so there is no one flash of the whole suite; these stand for it)
"$PY" tests/reels_check.py free build/host/used.flash build/host/demo/demo_end.flash build/host/locks/locks_save_end.flash \
    build/host/locks/project_clear_end.flash build/host/migrate/migrate_end.flash
R=build/host/reels
rm -rf $R                                            # (no render or dump of an earlier run read by mistake)
sh tests/reels_serve.sh
"$PY" tests/reels_check.py --frames tests/reels_load.txt $R/reels_load.txt $R
build/host/bloom_host $R/reels_load.txt $R > $R/log.txt || true
tail -1 $R/log.txt
if grep -q FAIL $R/log.txt || ! tail -1 $R/log.txt | grep -q "^host: .* simulated"; then grep FAIL $R/log.txt; echo "reels_load did not run to its end"; exit 1; fi
# the reels as sounds past 80 (reels_presets.txt), with the same banks
"$PY" tests/reels_check.py --frames tests/reels_presets.txt $R/reels_presets.txt $R
build/host/bloom_host $R/reels_presets.txt $R > $R/presets_log.txt || true
tail -1 $R/presets_log.txt
if grep -q FAIL $R/presets_log.txt || ! tail -1 $R/presets_log.txt | grep -q "^host: .* simulated"; then grep FAIL $R/presets_log.txt; echo "reels_presets did not run to its end"; exit 1; fi
"$PY" tests/reels_check.py free $R/before.flash
"$PY" tests/reels_check.py check $R
