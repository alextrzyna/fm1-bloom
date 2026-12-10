#!/bin/sh
# BLOOM's tests: the resonators and effects on their own, then the whole firmware in the host simulator.
set -e
cd "$(dirname "$0")/../app"
exec sh tests/run_tests.sh
