#!/usr/bin/env python3
"""The tape track's renders (tests/tape.txt): its steps sound on their steps, its level and its mute work."""
import struct, sys, wave

d = sys.argv[1] if len(sys.argv) > 1 else "build/host/tape"
bad = 0
def load(name):
    w = wave.open(d + "/" + name); ch = w.getnchannels()
    v = struct.unpack("<%dh" % (w.getnframes() * ch), w.readframes(w.getnframes()))
    return [v[i] / 32768 for i in range(0, len(v), ch)]
def first(x, a, b, thr):                         # the first sample over thr in x[a:b]
    for i in range(a, min(b, len(x))):
        if abs(x[i]) > thr: return i
    return -1
def check(ok, what):
    global bad
    print(("ok   " if ok else "FAIL ") + what); bad += not ok

if len(sys.argv) > 2 and sys.argv[2] == "places":   # tests/reels_places.txt: a step on an empty slot makes no sound
    pe = max(abs(v) for v in load("places_empty.wav"))
    check(pe < 1e-4, "a step on an empty slot is silent (peak %.6f, under -80 dB)" % pe)
    sys.exit(1 if bad else 0)

HALF = 44117.6                                   # half a bar at 120 a minute, in samples
x = load("tape.wav"); pk = max(abs(v) for v in x)
a = first(x, 0, len(x), pk * 0.05); b = first(x, a + int(HALF) - 400, len(x), pk * 0.05) if a >= 0 else -1
quiet = max(abs(v) for v in x[a + int(HALF) - 2400:a + int(HALF) - 400]) if a >= 0 else 1
check(pk > 0.02 and a >= 0 and b >= 0 and abs(b - a - HALF) < 200, "the tape track's two steps sound half a bar apart (%d samples; peak %.3f)" % (b - a, pk))
lo = max(abs(v) for v in load("tape_low.wav"))
check(lo < pk * 0.7 and lo > 0.002, "its level on knob 4: %.3f down to %.3f" % (pk, lo))
mu = max(abs(v) for v in load("tape_muted.wav"))
check(mu < pk * 0.02, "muted, it is silent (%.4f)" % mu)
sys.exit(1 if bad else 0)
