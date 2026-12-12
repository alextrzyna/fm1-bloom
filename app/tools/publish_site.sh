#!/bin/sh
# SPDX-License-Identifier: MPL-2.0
# BLOOM's site, published: base/tools/publish_site.sh's steps with tools/make_site.sh in place of the platform's
# make_site.py, so the site has the Reels page (reels/) that the front page and the manual link to. Use this, not the
# platform's script, which leaves reels/ out. It builds release VERSION (or takes PACKAGE, the attested one from the
# release's workflow), the emulator and the site, and pushes the site to the gh-pages branch of BLOOM's repository,
# replacing what was there. Nothing happens without a VERSION.
#   sh app/tools/publish_site.sh VERSION [PACKAGE]
# To build the site without pushing it: sh app/tools/make_site.sh PKG VERSION OUT_DIR
set -e
[ $# -ge 1 ] && [ $# -le 2 ] && [ -n "$1" ] || { echo "usage: sh app/tools/publish_site.sh VERSION [PACKAGE]   (builds and pushes the site)"; exit 2; }
V="$1"
if [ -n "${2:-}" ]; then
    PKG="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
    [ -f "$PKG" ] || { echo "publish_site.sh: no package $2"; exit 1; }
fi
cd "$(dirname "$0")/.."
APP="$(pwd)"
PY=python3; [ -x ../base/.venv/bin/python ] && PY=../base/.venv/bin/python
NAME="$(sed -n 's/^name *= *"\([^"]*\)".*/\1/p' fm1.toml | tr 'A-Z' 'a-z')"
if [ -z "${PKG:-}" ]; then
    "$PY" ../base/tools/build.py . --release "$V"
    PKG="$APP/build/$NAME-$V.fwsc"
fi
"$PY" ../base/tools/build.py . --web --release "$V"
rm -rf build/site
sh tools/make_site.sh "$PKG" "$V" build/site
REMOTE="$(git remote get-url origin)"
SHA="$(git rev-parse --short HEAD)"
cd build/site
rm -rf .git
git init -q -b gh-pages
git add -A
git commit -q -m "Site for $NAME $V (from $SHA)"
git push -q -f "$REMOTE" gh-pages
rm -rf .git
# ask GitHub Pages to build it now (the platform's script does: a push alone has left a deploy stuck on "building")
REPO="$(printf %s "$REMOTE" | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')"
gh api -X POST "repos/$REPO/pages/builds" >/dev/null 2>&1 || echo "(could not ask GitHub Pages to build: check the repository's Pages settings)"
echo "pushed the site for $NAME $V to gh-pages"
