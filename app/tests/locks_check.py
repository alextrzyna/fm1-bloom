#!/usr/bin/env python3
"""Three recordings of one pattern (an eight-step track played twice round, a note on its first and fifth steps):
tests/locks_sound_a.txt with no locks, _b with the fifth step locked to a long decay, _c with the fifth step locked
into the delay. The pattern is the same until the locked step; the locked step rings longer, each time round, and
the step after it as it did; the delay hears the locked step alone."""
import math, struct, sys, wave

def load(p):
    w = wave.open(p); n = w.getnframes(); d = struct.unpack("<%dh" % (2 * n), w.readframes(n))
    x = [d[i] + d[i + 1] for i in range(0, 2 * n, 2)]
    return x[next(i for i, v in enumerate(x) if abs(v) > 200):], w.getframerate()

def rms(x, a, b):
    return math.sqrt(sum(v * v for v in x[a:b]) / max(1, b - a)) + 1e-9

d = sys.argv[1]
a, fs = load(d + "/locks_a.wav"); b, _ = load(d + "/locks_b.wav"); c, _ = load(d + "/locks_c.wav")
t = lambda s: int(s * fs)
db = lambda x, y, s, e: 20 * math.log10(rms(x, t(s), t(e)) / rms(y, t(s), t(e)))
bad = 0
same = a[:t(0.45)] == b[:t(0.45)] == c[:t(0.45)]
print("locks: before the locked step the three are %s" % ("the same" if same else "DIFFERENT"))
bad += not same
for at in (0.5, 1.5):                 # the step locked to a long decay, both times round: as its four steps end
    r = db(b, a, at + 0.38, at + 0.48)
    print("locks: the locked step at %.1f s rings %+.1f dB against unlocked" % (at, r))
    bad += r < 6
r = db(b, a, 1.2, 1.3)                # the step after it (1.0 s): not locked
print("locks: the next step, unlocked, %+.1f dB" % r)
bad += abs(r) > 1.5
e = [x - y for x, y in zip(c, a)]     # what the delay adds: the two are otherwise the same recording
first, between, second = rms(e, t(0.6), t(0.9)), rms(e, t(1.25), t(1.45)), rms(e, t(1.65), t(1.85))
print("locks: the delay, after the locked step %.0f, after the unlocked one %.0f, the second time round %.0f" % (first, between, second))
bad += first < 1000 or second < 1000 or between > 0.5 * first
sys.exit(1 if bad else 0)
