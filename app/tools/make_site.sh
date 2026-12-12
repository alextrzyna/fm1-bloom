#!/bin/sh
# SPDX-License-Identifier: MPL-2.0
# BLOOM's site: the platform's (base/tools/make_site.py), then the Reels page (web/reels/, with tape.wasm, made by
# tools/build_reels.sh if it is missing or older than its sources) as reels/, and a link to it beside Install in the
# front page's header (the landing text links it too). The platform's maker has no place for a firmware's own page,
# and base/ is not changed for one. The page's loading (link.js) uses what the platform's maker puts beside it with
# companion = true: companion/companion.js, fm1ports.js, and the emulator's port part in emu/.
#   sh tools/make_site.sh PKG VERSION OUT_DIR      (PKG: a release package, tools/build.py . --release VERSION)
set -e
[ $# -eq 3 ] || { echo "usage: sh tools/make_site.sh PKG VERSION OUT_DIR"; exit 2; }
PKG="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
mkdir -p "$3"
OUT="$(cd "$3" && pwd)"
cd "$(dirname "$0")/.."
PY=python3; [ -x ../base/.venv/bin/python ] && PY=../base/.venv/bin/python
"$PY" ../base/tools/make_site.py . "$PKG" "$2" "$OUT"
W=web/reels
if [ ! -f $W/tape.wasm ] || [ -n "$(find dsp/tape.c dsp/tape.h reelmap.h reels.inc $W/preview.c -newer $W/tape.wasm)" ]; then
    sh tools/build_reels.sh
fi
[ -f "$OUT/companion/companion.js" ] && [ -f "$OUT/fm1ports.js" ] || { echo "make_site.sh: the site has no companion/companion.js or fm1ports.js (fm1.toml companion = true): the Reels page loads through them"; exit 1; }
mkdir -p "$OUT/reels"
cp $W/index.html $W/reels.js $W/bank.js $W/audio.js $W/store.js $W/link.js $W/archive.js $W/worklet.js $W/tape.wasm "$OUT/reels/"
sed '/<header class="site">/s#<a href="install/">Install</a>#&<a href="reels/">Reels</a>#' "$OUT/index.html" > "$OUT/index.html.tmp"
mv "$OUT/index.html.tmp" "$OUT/index.html"
grep -q '<header class="site">.*reels/">Reels</a>' "$OUT/index.html" || { echo "make_site.sh: no Install link in the index's header to put Reels beside"; exit 1; }
echo "site: $OUT: reels/ added"
