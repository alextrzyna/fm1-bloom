#!/bin/sh
# Proves a change left every existing render alone: builds BASE_REF's app/ in a scratch folder, runs the test suite
# there and here, and compares every .wav under build/host/ by name. Prints "N compared, M differ" and the names
# that differ; exits 1 if any differ or fewer than 80 were compared.
# SAME_ALLOW="a.wav b.wav" names renders (by file name) that may differ.
# The scratch folder holds only BASE_REF's app/; base/ is linked to this checkout's (it carries the toolchain).
# Usage: sh app/tests/same_renders.sh BASE_REF
[ $# -eq 1 ] || { echo "usage: sh app/tests/same_renders.sh BASE_REF" >&2; exit 2; }
REF=$1
APP=$(cd "$(dirname "$0")/.." && pwd)
ROOT=$(dirname "$APP")
SCRATCH="$APP/build/same_base.$$"
trap 'rm -rf "$SCRATCH"' EXIT INT TERM
mkdir -p "$SCRATCH" || exit 2
(cd "$ROOT" && git archive "$REF" app) | tar -x -C "$SCRATCH" || { echo "cannot read app/ of $REF" >&2; exit 2; }
ln -s "$ROOT/base" "$SCRATCH/base"

echo "suite on $REF"
(cd "$SCRATCH/app" && sh tests/run_tests.sh >"$SCRATCH/suite.log" 2>&1) || { tail -20 "$SCRATCH/suite.log"; echo "the suite fails on $REF" >&2; exit 2; }
echo "suite on this tree"
(cd "$APP" && sh tests/run_tests.sh >"$SCRATCH/here.log" 2>&1) || { tail -20 "$SCRATCH/here.log"; echo "the suite fails on this tree" >&2; exit 2; }

n=0; d=0
for f in $(cd "$SCRATCH/app/build/host" && find . -name '*.wav' | sort); do
    n=$((n+1))
    cmp -s "$SCRATCH/app/build/host/$f" "$APP/build/host/$f" && continue
    case " $SAME_ALLOW " in *" $(basename "$f") "*) continue ;; esac
    d=$((d+1)); echo "DIFF $f"
done
echo "$n compared, $d differ"
[ $d -eq 0 ] && [ $n -ge 80 ]
