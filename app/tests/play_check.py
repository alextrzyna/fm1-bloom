#!/usr/bin/env python3
# SPDX-License-Identifier: MPL-2.0
"""What tests/play.txt recorded: a bend of two semitones raises a sounding note by two semitones (string, bar, gong);
a note let go under the pedal rings on and stops when the pedal does; the arpeggiator plays sixteenths at 120; a held note steps back under the kit's kick and comes back, without a click; drive gives a bass note its upper harmonics and leaves it as loud; a long drum played as a bass stops with its key.
play_check.py DIR_OF_WAVS"""
import math, struct, sys, wave
D = sys.argv[1]; bad = 0
def load(name):
    w = wave.open(D + "/" + name + ".wav"); n = w.getnframes(); ch = w.getnchannels(); fs = w.getframerate()
    d = struct.unpack("<%dh" % (n * ch), w.readframes(n)); return [sum(d[i * ch:(i + 1) * ch]) / ch for i in range(n)], fs
def power(x, fs, f):
    w = 2 * math.pi * f / fs; c = 2 * math.cos(w); s1 = s2 = 0.0
    for v in x: s1, s2 = v + c * s1 - s2, s1
    return s1 * s1 + s2 * s2 - c * s1 * s2
def peak(x, fs, lo, hi):                      # the strongest partial between lo and hi, Hz
    x = x[:6000]; best, bf = -1.0, lo; f = lo
    while f < hi:
        p = power(x, fs, f)
        if p > best: best, bf = p, f
        f *= 1.004
    f = bf / 1.005
    while f < bf * 1.005:
        p = power(x, fs, f)
        if p > best: best, bf = p, f
        f *= 1.0003
    return bf
def rms(x): return math.sqrt(sum(v * v for v in x) / max(1, len(x)))
def check(ok, what):
    global bad
    print(("ok   " if ok else "FAIL ") + what); bad += not ok
for name in ("bend_string", "bend_bowl", "bend_gong"):
    x, fs = load(name); a = peak(x[int(0.3 * fs):], fs, 300.0, 2000.0); b = peak(x[int(1.1 * fs):], fs, a * 1.06, a * 1.19)
    cents = 1200 * math.log2(b / a)
    check(185 < cents < 215, "%s: its strongest partial %.1f Hz -> %.1f Hz, %+.0f cents (want +200)" % (name, a, b, cents))
x, fs = load("sus_off"); off = rms(x[int(0.9 * fs):int(1.3 * fs)])
x, fs = load("sus_on"); on = rms(x[int(0.9 * fs):int(1.3 * fs)])
x, fs = load("sus_up"); up = rms(x)
check(on > 4 * off and on > 100, "sustain: let go without the pedal %.0f, under it %.0f" % (off, on))
check(up < 0.5 * on, "sustain: after the pedal %.0f" % up)
x, fs = load("arp"); hop = int(fs * 0.005); env = [rms(x[i:i + hop]) for i in range(0, len(x) - hop, hop)]
on = [i for i in range(4, len(env)) if env[i] > 1.6 * max(1.0, min(env[i - 4:i])) and env[i] > 0.15 * max(env)]
on = [v for k, v in enumerate(on) if k == 0 or v - on[k - 1] > 12]
gaps = sorted((on[i + 1] - on[i]) * 5 for i in range(len(on) - 1)); med = gaps[len(gaps) // 2] if gaps else 0
check(14 <= len(on) <= 17 and 110 <= med <= 140, "arpeggiator: %d notes in 2 s, %d ms apart (want 16, 125)" % (len(on), med))
x, fs = load("duck"); before = rms(x[int(0.1 * fs):int(0.38 * fs)]); under = rms(x[int(0.42 * fs):int(0.47 * fs)]); back = rms(x[int(1.5 * fs):int(1.75 * fs)])
step = max(abs(x[i + 1] - x[i]) for i in range(int(0.395 * fs), int(0.43 * fs))); usual = max(abs(x[i + 1] - x[i]) for i in range(int(0.1 * fs), int(0.38 * fs)))
check(under < 0.45 * before and back > 0.75 * before, "ducking: a held note at %.0f, %.0f under the kick, %.0f a second later" % (before, under, back))
check(step < 1.5 * usual + 20, "ducking: no click as it goes down (largest step %.0f against %.0f before)" % (step, usual))
def hi(x, fs):                                # how much of a note is in its harmonics from 0.8 to 2 kHz (E1: 41.2 Hz)
    x = x[int(0.05 * fs):int(0.45 * fs)]
    return sum(power(x, fs, 41.2 * k) for k in range(20, 49)) / sum(power(x, fs, 41.2 * k) for k in range(1, 49))
x0, fs = load("drive0"); x1, fs = load("drive1"); h0, h1 = hi(x0, fs), hi(x1, fs); l0, l1 = rms(x0[:int(0.5 * fs)]), rms(x1[:int(0.5 * fs)])
check(h1 > 8 * h0 and h1 > 0.002,          # (a square wave would have 1.2% there)
      "drive: 0.8 to 2 kHz holds %.2f%% of a low bass note, %.2f%% driven" % (100 * h0, 100 * h1))
check(0.6 < l1 / l0 < 1.6, "drive: as loud (%.0f plain, %.0f driven)" % (l0, l1))
x, fs = load("bassoff"); held = rms(x[int(0.1 * fs):int(0.2 * fs)]); after = rms(x[int(0.45 * fs):int(0.6 * fs)])
y, fs = load("bassped"); ped = rms(y[int(0.45 * fs):int(0.6 * fs)])
check(after < 0.03 * held and ped > 0.3 * held, "a long drum as a bass: %.0f held, %.0f a quarter second after its key is let go, %.0f under the pedal" % (held, after, ped))
sys.exit(1 if bad else 0)
