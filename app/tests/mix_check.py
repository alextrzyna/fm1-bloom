#!/usr/bin/env python3
"""tests/mix_pan.txt's recording: a track panned hard left sounds on the left only."""
import math, struct, sys, wave
w = wave.open(sys.argv[1] + "/mixpan.wav"); n = w.getnframes(); d = struct.unpack("<%dh" % (2 * n), w.readframes(n))
l = math.sqrt(sum(x * x for x in d[0::2]) / n); r = math.sqrt(sum(x * x for x in d[1::2]) / n)
print("mix: left %.0f, right %.0f" % (l, r))
sys.exit(0 if l > 500 and r < l / 8 else 1)
