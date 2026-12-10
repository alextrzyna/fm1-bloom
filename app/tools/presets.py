#!/usr/bin/env python3
"""BLOOM's factory presets: this list -> presets.inc (levels balanced by measuring each with tests/level.c) and
tests/basic.txt (the simulator's script: every preset played and recorded, then the panel)."""
import math, os, subprocess, sys
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S, G, B, D, K, T = 0, 1, 2, 3, 4, 5
#  name          model dec bri hard  A   B   C   D | room size echo time frac regen chorus | oct
P = [
 # --- bowed and held: hold keys, lean on them ---
 ("BOWED GONG",  G, 92, 85, 30, 90, 40, 30, 35,  50, 80,  0, 60,  0, 45,  0,  1),
 ("SHIMMER",     G, 85, 92, 40, 99, 70, 80, 25,  55, 85, 35, 80, 70, 60, 30,  1),
 ("DARK DRONE",  G, 95, 60, 20, 45, 25, 10, 30,  60, 92,  0, 60,  0, 45, 20,  0),
 ("SING BOWL",   B, 88, 70, 50, 70, 50, 30, 35,  55, 70,  0, 60,  0, 45, 25,  2),
 ("GLASS HARP",  B, 80, 70, 50, 65, 10, 60, 25,  50, 72, 20, 70, 30, 50, 30,  2),
 ("GLASSCHOIR",  B, 85, 80, 40, 75, 35, 62, 55,  60, 85,  0, 60,  0, 45, 70,  2),
 ("BOWED BAR",   B, 80, 75, 60, 75,  0,  5, 15,  35, 55,  0, 60,  0, 45, 20,  2),
 ("PLATE BOW",   B, 85, 70, 50, 80, 30, 85, 40,  50, 65,  0, 60,  0, 45, 20,  1),
 ("SLOW BOWLS",  B, 92, 60, 30, 60, 70, 35, 85,  65, 88, 25, 85, 20, 55, 40,  1),
 ("IRON WIND",   G, 80, 95, 60, 99, 90, 95, 45,  45, 75, 30, 40, 60, 50, 10,  2),
 # --- gongs and metal: strike soft and hard ---
 ("BLOOM GONG",  G, 92, 85, 30, 90, 40, 30,  0,  45, 62,  0, 60,  0, 45,  0,  0),
 ("TAM-TAM",     G, 97, 92, 35, 99, 55, 60,  0,  50, 75,  0, 60,  0, 45,  0,  0),
 ("SOFT GONG",   G, 88, 60, 20, 25, 40, 30,  0,  50, 70,  0, 60,  0, 45,  0,  0),
 ("THAI GONG",   G, 85, 70, 45, 35, 10,  5,  0,  40, 60,  0, 60,  0, 45,  0,  1),
 ("CHINA",       G, 70, 95, 85, 99, 80, 90,  0,  30, 50,  0, 60,  0, 45,  0,  1),
 ("BELL PLATE",  G, 82, 90, 80, 50, 65, 40,  0,  45, 68,  0, 60,  0, 45,  0,  2),
 ("ANVIL",       G, 45, 95, 95, 70, 95, 99,  0,  25, 40,  0, 60,  0, 45,  0,  2),
 ("TEMPLE",      G, 99, 75, 25, 60, 30, 15,  0,  70, 95,  0, 60,  0, 45,  0,  0),
 ("SPLASH",      G, 55, 99, 90, 99, 99, 99,  0,  30, 45, 20, 35,  0, 30,  0,  2),
 # --- strings: the pluck's force is the expression ---
 ("BEND STEEL",  S, 75, 65, 75, 80,  0,  5,  0,  25, 45, 25, 55,  0, 40,  0,  2),
 ("SITAR",       S, 82, 60, 70, 25, 45,  0,  0,  30, 50,  0, 60,  0, 45,  0,  2),
 ("TANPURA",     S, 92, 75, 50,  0, 30,  0,  0,  40, 55,  0, 60,  0, 45, 15,  1),
 ("GONG HARP",   S, 80, 70, 70, 20,  0,  5, 85,  35, 60,  0, 60,  0, 45,  0,  2),
 ("KOTO",        S, 70, 70, 90, 45,  0, 15,  0,  35, 55,  0, 60,  0, 45,  0,  2),
 ("HARP",        S, 85, 55, 45,  0,  0,  0,  0,  45, 65,  0, 60,  0, 45, 10,  2),
 ("PIANO WIRE",  S, 85, 70, 80, 15,  0, 60,  0,  30, 55,  0, 60,  0, 45, 10,  2),
 ("KALIMBA",     S, 55, 40, 90, 40,  0, 30,  0,  25, 40, 35, 50,  0, 50,  0,  2),
 ("RUBBERBASS",  S, 60, 35, 50, 99,  0,  0,  0,  10, 30,  0, 60,  0, 45,  0,  0),
 ("BUZZ BASS",   S, 70, 60, 70, 30, 70,  0,  0,  10, 30,  0, 60,  0, 45,  0,  0),
 ("WIRE CLAV",   S, 45, 80, 99, 20, 25, 40,  0,  15, 30,  0, 60,  0, 45,  0,  2),
 ("SAROD",       S, 78, 70, 85, 60, 20, 10, 50,  35, 55,  0, 60,  0, 45,  0,  1),
 ("TWELVE",      S, 80, 85, 80, 10,  8,  0,  0,  30, 50,  0, 60,  0, 45, 60,  2),
 # --- mallets: bars, bowls, glass and plates, struck ---
 ("STRUCKBOWL",  B, 92, 80, 70,  0, 50, 30,  0,  50, 70, 30, 75, 20, 55,  0,  2),
 ("VIBES",       B, 80, 60, 55,  0,  0,  5,  0,  35, 50,  0, 60,  0, 45, 35,  2),
 ("MARIMBA",     B, 45, 30, 40,  0,  0, 10,  0,  25, 40,  0, 60,  0, 45,  0,  1),
 ("GLOCKEN",     B, 75, 95, 95,  0,  0,  8,  0,  40, 55,  0, 60,  0, 45,  0,  3),
 ("CRYSTAL",     B, 85, 90, 85,  0, 15, 60,  0,  50, 70, 25, 65, 40, 50, 20,  3),
 ("GAMELAN",     B, 82, 75, 75,  0, 85, 35,  0,  40, 60,  0, 60,  0, 45,  0,  2),
 ("STEEL PAN",   B, 60, 70, 65,  0, 30, 90,  0,  30, 45,  0, 60,  0, 45, 15,  2),
 ("MUSIC BOX",   B, 65, 85, 99,  0,  0, 12,  0,  35, 50, 20, 45,  0, 35,  0,  3),
 # --- ambient: the effects do half the playing ---
 ("FRACTURED",   B, 85, 75, 80,  0, 30, 30,  0,  45, 75, 85, 80, 85, 65, 20,  2),
 ("FROZENLAKE", B, 95, 85, 60,  0, 60, 62,  0,  75, 95, 45, 90, 60, 60, 30,  3),
 ("RAIN",        S, 40, 60, 95,  0,  0, 35,  0,  40, 60, 80, 30, 99, 70,  0,  3),
 ("DRIFT",       B, 88, 65, 40, 55, 20, 60, 70,  60, 88, 60, 95, 45, 60, 50,  2),
 ("CATHEDRAL",   G, 95, 65, 20, 40, 30, 20,  0,  90, 99,  0, 60,  0, 45,  0,  0),
 ("ECHO HARP",   S, 80, 60, 55,  0,  0,  0,  0,  40, 65, 75, 70,  0, 60, 15,  2),
 ("GHOSTS",      S, 90, 75, 45,  0, 35,  0, 70,  55, 80, 55, 85, 75, 60, 25,  1),
 ("STORM",       G, 75, 99, 70, 99, 95, 99, 55,  50, 80, 50, 50, 90, 65,  0,  1),
 # --- bass ---
 ("SUB BASS",    D, 78, 18, 40, 12,  0,  0,  0,   0, 30,  0, 60,  0, 45,  0,  0),
 ("808 BASS",    D, 99, 40, 70, 45,  0,  0,  0,   0, 30,  0, 60,  0, 45,  0,  0),
 ("PICK BASS",   S, 65, 75, 90, 25,  0, 10,  0,   8, 30,  0, 60,  0, 45,  0,  0),
 ("UPRIGHT",     S, 62, 30, 45, 50,  0,  0,  0,  12, 35,  0, 60,  0, 45,  0,  0),
 ("FRETLESS",    S, 72, 45, 55, 85, 10,  0,  0,  15, 40,  0, 60,  0, 45, 25,  0),
 # --- drums: the kit (each pitch class a sound), and its sounds alone, tuned by the key ---
 ("KIT",         K,  0,  0,  0,  0,  0,  0,  0,  20, 40,  0, 60,  0, 45,  0,  2),
 ("KICK",        D, 47,  5, 75, 72,  2, 25,  8,   0, 30,  0, 60,  0, 45,  0,  0),
 ("SNARE",       D, 28, 55, 80, 22, 66, 55, 44,  15, 35,  0, 60,  0, 45,  0,  1),
 ("HAT",         D,  5,  0, 50,  0, 99, 72, 14,   5, 30,  0, 60,  0, 45,  0,  2),
 ("TOM",         D, 48, 25, 55, 35,  8, 30, 15,  15, 40,  0, 60,  0, 45,  0,  1),
 ("CLAP",        D, 10,  0, 50,  0, 99, 48, 38,  25, 45,  0, 60,  0, 45,  0,  2),
 ("COWBELL",     D, 28, 90, 80,  0,  5, 60, 10,  10, 30,  0, 60,  0, 45,  0,  3),
 ("ZAP",         D, 35, 30, 20, 99, 10, 50, 20,  20, 45, 40, 45, 30, 50,  0,  2),
 ("NOISE HIT",   D, 15,  0, 50,  0, 99, 30, 60,  30, 55,  0, 60,  0, 45,  0,  2),
 # --- tape: voices from old films, a word a key (OCT: the next sixteen); REEL TONE SPEED REVERSE | HOLD WOW
 ("WARM KEYS",   B, 60, 42, 42,  0,  0,  5,  0,  35, 55, 30, 91,  0, 45, 50,  2),
 ("VOICES",      T,  0, 99, 50,  0,  0, 25,  0,  30, 60, 25, 85,  0, 45,  0,  2),
 ("OLD FILM",    T,  3, 62, 50,  0,  0, 60,  0,  35, 60, 35, 85,  0, 50,  0,  2),
 ("BACKWARDS",   T,  5, 80, 50, 99, 99, 40,  0,  70, 85, 30, 85,  0, 45,  0,  2),
 ("SLOW TAPE",   T,  1, 70, 30,  0, 99, 75,  0,  55, 80, 45, 85,  0, 55,  0,  2),
]
assert len(P) == 67 and all(len(p[0]) <= 10 for p in P), len(P)

def measure():
    exe = os.path.join(HERE, "build/host/level")
    os.makedirs(os.path.dirname(exe), exist_ok=True)
    subprocess.check_call(["cc", "-O2", "-ffp-contract=off", "-I" + os.path.join(HERE, "../base/include"), "-I" + os.path.join(HERE, "dsp"),
                           os.path.join(HERE, "tests/level.c"), os.path.join(HERE, "dsp/res.c"), "-lm", "-o", exe])
    out = []
    for p in P:
        if p[1] == T:
            out.append((0.13, 0.5, 0.0))
            continue
        r = subprocess.check_output([exe] + [str(x) for x in p[1:9]] + [str(p[16])]).decode().split()
        out.append(tuple(float(x) for x in r))
    return out

m = measure()
TARGET = 0.13                                            # the loudest half second's RMS, two notes
rows, report = [], []
for p, (rms, pk, tail) in zip(P, m):
    lvl = 60 + round(20 * math.log10(TARGET / max(rms, 1e-4)) / 0.4)
    if p[1] == D and p[2] < 60:                          # a drum is short: by its peak
        lvl = 60 + round(20 * math.log10(0.95 / max(pk, 1e-3)) / 0.4)
    if p[1] in (K, T):
        lvl = 60
    lvl = max(25, min(99, lvl))
    rows.append('    {"%s", {%s}},' % (p[0], ", ".join(str(x) for x in list(p[1:16]) + [lvl, p[16]])))
    report.append("%-11s rms %.3f peak %.2f tail %.3f -> level %d%s" % (p[0], rms, pk, tail, lvl, "  QUIET" if rms < 0.02 else ""))
open(os.path.join(HERE, "presets.inc"), "w").write("/* generated by tools/presets.py: do not edit */\n" + "\n".join(rows) + "\n")
print("\n".join(report))

L = ["# BLOOM in the host simulator (generated by tools/presets.py): build/host/bloom_host tests/basic.txt build/host",
     "wait 600", "expect patch 1", "expect model %d" % P[0][1], "shot boot.png"]
for i, p in enumerate(P):
    root = 57 + 12 * (p[16] - 2)
    L += ["expect patch %d" % (i + 1), "expect model %d" % p[1], "wav p%02d.wav" % (i + 1)]
    for j, n in enumerate((root, root + 7, root + 12)):
        L += ["midi 90 %02X %02X" % (n, (0x7F, 0x60, 0x70)[j]), "wait 300"]
    L += ["expect voices 3" if p[1] < D else "wait 1", "wait 1500"] + ["midi 80 %02X 00" % n for n in (root, root + 7, root + 12)]
    L += ["wait 900", "midi B0 7B 00", "wait 80", "wavstop", "turn PRESET 1", "wait 100"]
L += ["expect patch %d" % (len(P) + 1), "turn PRESET -%d" % len(P), "wait 120", "expect patch 1", "expect decay %d" % P[0][2], "turn K1 -5", "wait 120",
      "expect decay %d" % (P[0][2] - 5), "expect dirty 1", "turn ALGO 1", "wait 120", "expect model %d" % ((P[0][1] + 1) % 3),
      "turn ALGO -1", "wait 120", "tap EDIT", "wait 100", "expect page 1", "tap REC", "wait 200", "shot frozen.png", "tap REC", "wait 100",
      "tap SAVE", "wait 300", "expect dirty 0", "reboot", "wait 600", "expect patch 1", "expect decay %d" % (P[0][2] - 5),
      "midi C0 14", "wait 150", "expect patch 21", "expect model %d" % P[20][1], "key 7 down", "wait 200", "expect voices 1", "key 7 up", "shot end.png"]
open(os.path.join(HERE, "tests/basic.txt"), "w").write("\n".join(L) + "\n")
