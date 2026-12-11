#!/usr/bin/env python3
"""tests/leave.txt's shot: the two lines between each pair of strips are black."""
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB")
bad = 0
for l in range(6):
    for y in (32 + l * 23 + 21, 32 + l * 23 + 22):
        bad += sum(1 for x in range(240) if sum(im.getpixel((x, y))) > 60)
print("leave: %d lit pixels between the strips" % bad)
sys.exit(1 if bad else 0)
