#!/usr/bin/env python3
"""What a preset really sounds when a note is held: its strongest partials, as note names and cents, against the
note asked for. A bowed gong asked for D gives a cluster near B: the MIDI says nothing about that.
  partials.py "PRESET" NOTE [PRESSURE 0..127] [more presets...]     (needs numpy: run with a python that has it)"""
import os, re, subprocess, sys, tempfile, wave
import numpy as np
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = re.findall(r'\{"([^"]+)"', open(os.path.join(HERE, "presets.inc")).read())
N = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
def nm(f):
    m = 69 + 12 * np.log2(f / 440); r = int(round(m)); return "%s%d%+03.0f" % (N[r % 12], r // 12 - 1, (m - r) * 100)
def partials(x, sr, t, n=6, lo=40, hi=4000):
    W = 32768; seg = x[int(t * sr):int(t * sr) + W]
    if len(seg) < W: return []
    P = np.abs(np.fft.rfft(seg * np.hanning(W))); f = np.fft.rfftfreq(W, 1 / sr); P[(f < lo) | (f > hi)] = 0; top = P.max(); out = []
    while len(out) < n and top > 0:
        i = int(P.argmax())
        if P[i] < top * 0.1: break
        out.append((f[i], 20 * np.log10(P[i] / top))); P[max(0, i - 14):i + 14] = 0
    return out
def render(preset, note, press):
    T = tempfile.mkdtemp(); s = ["master 4096", "wait 300", "midi C0 %02X" % NAMES.index(preset), "wait 300", "wav p.wav", "midi 90 %02X 64" % note, "midi D0 %02X" % press, "wait 5000", "midi 80 %02X 00" % note, "wait 300", "wavstop"]
    open(os.path.join(T, "s.txt"), "w").write("\n".join(s) + "\n")
    subprocess.run([os.path.join(HERE, "build/host/bloom_host"), os.path.join(T, "s.txt"), T], capture_output=True)
    w = wave.open(os.path.join(T, "p.wav")); x = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").reshape(-1, 2).mean(1) / 32768
    return x, w.getframerate()
if __name__ == "__main__":
    note = int(sys.argv[2]); press = int(sys.argv[3]) if len(sys.argv) > 3 and sys.argv[3].isdigit() else 64
    for p in [sys.argv[1]] + [a for a in sys.argv[3:] if not a.isdigit()]:
        x, sr = render(p, note, press)
        for t in (1.0, 3.5):
            print("%-11s asked %s  at %.1fs (%5.1f dB): %s" % (p, nm(440 * 2 ** ((note - 69) / 12))[:-3], t, 10 * np.log10(np.mean(x[int(t * sr):int(t * sr) + 32768] ** 2) + 1e-12), "  ".join("%s(%.0f)" % (nm(a), b) for a, b in partials(x, sr, t))))
