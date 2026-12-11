#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy"]
# ///
"""TAPE's reels: samples/reels.json -> reels.inc (8-bit mu-law at a third of the output's rate, packed without loss by tapepack.py, with slice starts).

reels.json: [{"name": "COUNT", "file": "count.wav", "slices": "auto" | [seconds, ...], "max": 16, "gain_db": 0}, ...]
"auto" cuts where the sound starts again after a pause (words, phrases). Every reel is normalised."""
import json, os, subprocess, sys
import numpy as np
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tapepack
RATE = 44117.6 / 3


def ulaw(x):                                  # G.711, x in +-1 -> bytes
    v = np.clip(np.round(np.abs(x) * 32124), 0, 32124).astype(np.int64) + 0x84
    e = np.floor(np.log2(v)).astype(np.int64) - 7
    m = (v >> (e + 3)) & 15
    return (~((np.where(x < 0, 0x80, 0)) | (e << 4) | m) & 0xFF).astype(np.uint8)


def auto_slices(x, most):
    w = int(RATE * 0.01)
    env = np.sqrt(np.convolve(x * x, np.ones(w) / w, "same"))
    quiet = env < max(env.max() * 0.045, 1e-4)
    cuts, i, n, gap = [0], 0, len(x), int(RATE * 0.11)
    while i < n:
        if quiet[i]:
            j = i
            while j < n and quiet[j]:
                j += 1
            if j - i >= gap and j < n and i > 0:
                cuts.append(max(0, j - int(RATE * 0.012)))
            i = j
        else:
            i += 1
    while len(cuts) > most:                   # too many: the two closest joined
        d = np.diff(cuts)
        cuts.pop(int(np.argmin(d)) + 1)
    return cuts


def main():
    d = os.path.join(HERE, "samples")
    reels = json.load(open(os.path.join(d, "reels.json")))
    data, slices, rows, at = [], [], [], 0
    for r in reels:
        raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", os.path.join(d, r["file"]), "-ac", "1", "-af",
                                       "highpass=f=90,lowpass=f=6400", "-ar", "%d" % round(RATE), "-f", "f32le", "-"])
        x = np.frombuffer(raw, dtype=np.float32).astype(np.float64)
        x = x / max(1e-9, np.abs(x).max()) * 0.97 * 10 ** (r.get("gain_db", 0) / 20)
        sl = r.get("slices", "auto")
        cuts = auto_slices(x, r.get("max", 16)) if sl == "auto" else [int(s * RATE) for s in sl]
        rows.append((r["name"], at, len(x), len(cuts), len(slices)))
        slices += cuts
        data.append(ulaw(x))
        at += len(x)
        print("%-10s %6.2f s  %2d slices at %s" % (r["name"], len(x) / RATE, len(cuts), " ".join("%.2f" % (c / RATE) for c in cuts)), file=sys.stderr)
    blob = np.concatenate(data)
    with open(os.path.join(HERE, "reels.inc"), "w") as f:
        f.write("/* made by tools/reels.py from samples/reels.json: do not edit */\n")
        text, packed = tapepack.c_text(bytes(int(b) for b in blob))   # (packed without loss: tools/tapepack.py)
        f.write(text)
        f.write("static const uint32_t TAPE_SLICE[] = {%s};\n" % ", ".join(str(s) for s in slices))
        f.write("static const reel_t REELS[] = {\n")
        for name, a, n, ns, first in rows:
            f.write('    {"%s", %d, %d, %d, %d},\n' % (name, a, n, ns, first))
        f.write("};\n")
    print("%d reels, %.1f s, %d B packed into %d" % (len(rows), len(blob) / RATE, len(blob), packed), file=sys.stderr)


main()
