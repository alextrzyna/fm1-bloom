#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy"]
# ///
"""Every preset played at several keys: does what sounds belong to the key pressed? For each, the strongest partials
as degrees of the key's scale (1 the key itself, 5 its fifth, ...) with cents. Flags a preset whose strongest partial
is not the key, its fifth, fourth or ninth within 20 cents (or its own 5th or 7th harmonic), at more than one key in four.
  tuning_audit.py [PRESET ...]      (all pitched presets by default; bowed ones are held with pressure)"""
import os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import partials as P
DEG = ["1", "b2", "2", "b3", "3", "4", "b5", "5", "b6", "6", "b7", "7"]
def deg(r):
    c = 1200 * np.log2(r); k = int(round(c / 100)); return DEG[k % 12], c - 100 * k
SKIP = {"VOICES", "OLD FILM", "BACKWARDS", "SLOW TAPE", "KIT", "KICK", "SNARE", "HAT", "TOM", "CLAP", "COWBELL", "ZAP", "NOISE HIT"}
BOWED = set(P.NAMES[:10])
bad = []
for name in (sys.argv[1:] or [n for n in P.NAMES if n not in SKIP]):
    off, rows = 0, []
    for note in (38, 45, 52, 59, 66, 73, 80):
        x, sr = P.render(name, note, 64 if name in BOWED else 0); f0 = 440 * 2 ** ((note - 69) / 12)
        pr = sorted(P.partials(x, sr, 3.0 if name in BOWED else 0.35, n=4, hi=8000), key=lambda q: -q[1])
        if not pr: rows.append("%d: silent" % note); continue
        d, c = deg(pr[0][0] / f0); ok = (d in ("1", "5", "4", "2") and abs(c) <= 20) or (d == "3" and -20 <= c <= 0) or (d == "b7" and -36 <= c <= -26)   # (the 5th and 7th harmonics are the note's own)
        off += not ok; rows.append("%d: %s" % (note, " ".join("%s%+03.0f" % deg(a / f0) + ("" if i else "") for i, (a, b) in enumerate(pr[:3]))) + ("" if ok else " <--"))
    flag = off > 1
    if flag: bad.append(name)
    print("%-11s %s%s" % (name, "OFF " if flag else "ok  ", "   ".join(rows)), flush=True)
if not sys.argv[1:]:                                      # the kit's cymbals: noise, not notes (a crash that rings one pitch is in one key only)
    import subprocess, tempfile, wave
    for n, nm_ in ((42, "hat"), (44, "crash"), (46, "open hat"), (47, "ride")):
        T = tempfile.mkdtemp(); open(os.path.join(T, "s.txt"), "w").write("\n".join(["master 4096", "wait 300", "wav p.wav", "midi 99 %02X 70" % n, "wait 1500", "wavstop"]) + "\n")
        subprocess.run([os.path.join(P.HERE, "build/host/bloom_host"), os.path.join(T, "s.txt"), T], capture_output=True)
        w = wave.open(os.path.join(T, "p.wav")); x = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").reshape(-1, 2).mean(1) / 32768; sr = w.getframerate()
        seg = x[int(0.05 * sr):int(0.05 * sr) + 8192]; S = np.abs(np.fft.rfft(seg * np.hanning(8192))) ** 2; i = int(S.argmax()); share = S[max(0, i - 3):i + 4].sum() / S.sum()
        tonal = share > 0.2
        if tonal: bad.append("kit " + nm_)
        print("kit %-8s %s strongest partial holds %2.0f%% of it" % (nm_, "TONAL" if tonal else "ok   ", 100 * share))
print("\noff-key presets: %s" % (", ".join(bad) or "none"))
sys.exit(1 if [b for b in bad if b not in ("GONG HARP", "DRIFT")] else 0)             # (those two are meant: a gong body at one pitch; a delay that drifts)
