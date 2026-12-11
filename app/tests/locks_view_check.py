#!/usr/bin/env python3
"""tests/locks_view.txt's shots. Track 4's row has a note on steps 1 and 5; step 5 is locked. Its cell differs from
step 1's (the dot) only once it is locked, on the chosen track's row and when another track is chosen; the bottom band
changes while the lock page shows and is the tempo's again after."""
import sys
from PIL import Image
d = sys.argv[1]
im = {n: Image.open("%s/view_%s.png" % (d, n)).convert("RGB") for n in ("before", "lock", "after", "other")}
ROW_Y, ROW_H, CELL_X, CELL_W = 34, 23, 28, 13
def cell(i, step, trk=3):
    x, y = CELL_X + step * CELL_W, ROW_Y + trk * ROW_H + 2
    return [i.getpixel((x + a, y + b)) for b in range(15) for a in range(CELL_W - 2)]
def band(i):
    return [i.getpixel((x, y)) for y in range(174, 240) for x in range(0, 200)]   # (not the voices and load at its right)
diff = lambda i: sum(1 for p, q in zip(cell(i, 0), cell(i, 4)) if p != q)
bad = 0
print("locks view: step 5's cell differs from step 1's by %d pixels before, %d locked, %d with another track chosen"
      % (diff(im["before"]), diff(im["after"]), diff(im["other"])))
bad += diff(im["before"]) != 0 or not 4 <= diff(im["after"]) <= 40 or not 4 <= diff(im["other"]) <= 40
b = sum(1 for p, q in zip(band(im["before"]), band(im["lock"])) if p != q)
a = sum(1 for p, q in zip(band(im["before"]), band(im["after"])) if p != q)
print("locks view: the bottom band differs by %d pixels on the lock page, %d after" % (b, a))
bad += b < 200 or a != 0
sys.exit(1 if bad else 0)
