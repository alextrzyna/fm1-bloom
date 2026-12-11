#!/usr/bin/env python3
"""The sequencer's renders (tests/seq.txt): the steps start on their sample, what was played comes round again."""
import struct, sys, wave

d = sys.argv[1] if len(sys.argv) > 1 else "build/host/seq"
bad = 0
def load(name):
    w = wave.open(d + "/" + name); ch = w.getnchannels()
    v = struct.unpack("<%dh" % (w.getnframes() * ch), w.readframes(w.getnframes()))
    return [v[i] / 32768 for i in range(0, len(v), ch)]
def onsets(x, thr=0.02, gap=2500):               # where the sound starts again after a silence
    o, last = [], -10**9
    for i, v in enumerate(x):
        if abs(v) > thr:
            if i - last > gap: o.append(i)
            last = i
    return o
def check(ok, what):
    global bad
    print(("ok   " if ok else "FAIL ") + what); bad += not ok

BAR4 = 44117.6 * 60 / 110                        # four steps at 110 a minute, in samples
k = onsets(load("kick.wav"))
gaps = [b - a for a, b in zip(k, k[1:])]
check(len(k) >= 5 and all(abs(g - BAR4) < 2 for g in gaps), "four kicks a bar, each on its sample (%s)" % gaps)
r, l = onsets(load("rec.wav")), onsets(load("loop.wav"))
check(len(r) >= 3 and all(abs(b - a - BAR4) < 2 for a, b in zip(r[1:], r[2:])), "the kit keeps time under the recording")
check(len(l) >= 4 and max(abs(v) for v in load("loop.wav")) > 0.3, "the pattern goes round with what was played")
m = load("muted.wav")
check(max(abs(v) for v in m) < 0.6 and len(onsets(m)) <= 3, "a muted kit is silent (the bass alone: %d onsets)" % len(onsets(m)))
BAR = 44117.6 * 2                               # a bar at 120 a minute
g = onsets(load("song.wav"))
sg = [b - a for a, b in zip(g, g[1:])]
check(len(g) == 4 and abs(sg[0] - BAR) < 3 and abs(sg[1] - BAR) < 3 and abs(sg[2] - BAR / 2) < 3,
      "the song: pattern A twice, then B, then it stops (kicks %s samples apart)" % sg)
g = onsets(load("song2.wav"))
sg = [b - a for a, b in zip(g, g[1:])]
check(len(g) == 3 and all(abs(v - BAR / 2) < 3 for v in sg), "from slot 2: B's two kicks, then slot 5's A, the empty slots skipped (%s)" % sg)
check(len(onsets(load("song3.wav"))) == 1, "a 32-step pattern is two bars in the song: one kick, then the end")
sys.exit(1 if bad else 0)
