#!/usr/bin/env python3
"""Where the render's time goes, on the FM-1: microseconds a block (5805 is the whole budget) in each part of it and
in each kind of voice, MASTER at 0 first (fm1_remote.py master 0). Needs a measuring build: BLOOM_PROF defined in
dsp/res.h, built and installed. Run with ../base/.venv/bin/python."""
import re, sys, time, mido, os
APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = re.findall(r'\{"([^"]+)"', open(os.path.join(APP, "presets.inc")).read())
i = mido.open_input(next(n for n in mido.get_input_names() if "FM" in n)); o = mido.open_output(next(n for n in mido.get_output_names() if "FM" in n))
def cc(c, v): o.send(mido.Message("control_change", control=c, value=v))
def prof(wait=1.2):
    while i.poll(): pass
    cc(118, 127); time.sleep(0.15)          # reset the sums
    while i.poll(): pass
    time.sleep(wait); cc(118, 127); t = time.time()
    while time.time() - t < 0.6:
        m = i.poll()
        if m and m.type == "sysex" and len(m.data) >= 35 and m.data[2] == 0x50:
            d = m.data[3:]; return [(d[2 * k] << 7) | d[2 * k + 1] for k in range(16)]
        time.sleep(0.002)
    return None
LAB = ["total", "pre", "seq", "half0", "wait1", "finish", "tape", "fx", "out", "str0", "gong0", "bowl0", "-", "-", "half1", "-"]
def show(label, v):
    if not v: print("%-22s no answer" % label); return
    print("%-22s " % label + "  ".join("%s %d" % (LAB[k], v[k]) for k in (0, 1, 2, 3, 4, 14, 5, 6, 7, 8, 9, 10, 11)), flush=True)
def fx(chorus=0, echo=0, space=0):
    for c, v in ((20, chorus), (21, echo), (22, 60), (23, 0), (24, 40), (25, space), (26, 50)): cc(c, v)
NOTES = [43, 50, 55, 59, 62, 67, 71, 74]
def case(label, preset, k, press=None, **f):
    cc(123, 0); time.sleep(0.5); o.send(mido.Message("program_change", channel=0, program=NAMES.index(preset))); time.sleep(0.5); fx(**f); time.sleep(2.5)
    show(label + " idle", prof(0.8))
    for n in NOTES[:k]: o.send(mido.Message("note_on", note=n, velocity=100))
    if press is not None: o.send(mido.Message("aftertouch", value=press))
    time.sleep(0.8); show(label + " x%d" % k, prof())
    for n in NOTES[:k]: o.send(mido.Message("note_off", note=n))
    cc(123, 0); time.sleep(0.5)
case("HARP", "HARP", 8)
case("HARP, every effect", "HARP", 8, chorus=60, echo=60, space=60)
case("HARP, the room", "HARP", 8, space=60)
fx()
for lab, f in (("chorus", {"chorus": 60}), ("echo", {"echo": 60}), ("room", {"space": 60})):
    fx(**f); time.sleep(0.8); show("fx " + lab, prof(0.8))
case("BLOOM GONG", "BLOOM GONG", 8)
case("BOWED GONG", "BOWED GONG", 8, press=80)
case("STRUCKBOWL", "STRUCKBOWL", 8)
case("GLASS HARP", "GLASS HARP", 8, press=80)
case("808 BASS", "808 BASS", 8)
cc(123, 0); o.send(mido.Message("program_change", channel=0, program=NAMES.index("HARP")))
