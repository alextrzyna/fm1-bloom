#!/bin/sh
# Build BLOOM: ./build.sh            the firmware package, app/build/bloom.fwsc
#              ./build.sh --host     the simulator, app/build/host/bloom_host
#              ./build.sh --web      the browser emulator
#              ./build.sh --release X.Y
# Uses base/.venv's Python when base/tools/setup_toolchain.sh has made it, else python3.
set -e
cd "$(dirname "$0")"
PY=python3; [ -x base/.venv/bin/python ] && PY=base/.venv/bin/python
exec "$PY" base/tools/build.py app "$@"
