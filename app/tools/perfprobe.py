#!/usr/bin/env python3
"""Where the FM-1's time goes: on the device, MASTER at 0, each kind of voice held 1, 2, 4, 8 at a time (and the
effects alone), the firmware's own load figure read back (CC 119). Run with ../base/.venv/bin/python.
  perfprobe.py [quick]"""
import os, re, sys, time, mido
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = re.findall(r'\{"([^"]+)"', open(os.path.join(HERE, "presets.inc")).read())
i = mido.open_input(next(n for n in mido.get_input_names() if "FM" in n)); o = mido.open_output(next(n for n in mido.get_output_names() if "FM" in n))
def cc(c, v, ch=0): o.send(mido.Message("control_change", channel=ch, control=c, value=v))
def load(n=4):
    r = []
    for _ in range(n):
        while i.poll(): pass
        cc(119, 127); t = time.time()
        while time.time() - t < 0.4:
            m = i.poll()
            if m and m.type == "sysex" and len(m.data) >= 6 and m.data[1] == 0x42: r.append(m.data[3]); break
            time.sleep(0.002)
        time.sleep(0.25)
    return sum(r) / max(1, len(r))
def fx(chorus=0, echo=0, space=0, size=50):
    for c, v in ((20, chorus), (21, echo), (22, 60), (23, 0), (24, 40), (25, space), (26, size)): cc(c, v)
NOTES = [43, 50, 55, 59, 62, 67, 71, 74]
def case(label, preset, ks, press=None, **f):
    cc(123, 0); time.sleep(0.4); o.send(mido.Message("program_change", channel=0, program=NAMES.index(preset))); time.sleep(0.5); fx(**f); time.sleep(0.3)
    base = load(); row = []
    for k in ks:
        for n in NOTES[:k]: o.send(mido.Message("note_on", note=n, velocity=100))
        if press is not None: o.send(mido.Message("aftertouch", value=press))
        time.sleep(1.0); v = load(); row.append((k, v))
        for n in NOTES[:k]: o.send(mido.Message("note_off", note=n))
        cc(123, 0); time.sleep(0.5)
    print("%-26s idle %4.1f%% | %s | per voice %.1f%%" % (label, base, "  ".join("%d: %4.1f%%" % kv for kv in row), (row[-1][1] - base) / row[-1][0]), flush=True)
ks = (1, 4, 8)
case("effects off", "HARP", (), ) if False else None
cc(123, 0); time.sleep(0.5); o.send(mido.Message("program_change", channel=0, program=NAMES.index("HARP"))); time.sleep(0.5)
for lab, f in (("nothing", {}), ("chorus", {"chorus": 60}), ("echo", {"echo": 60}), ("room", {"space": 60}), ("all three", {"chorus": 60, "echo": 60, "space": 60})):
    fx(**f); time.sleep(0.6); print("idle, %-10s %4.1f%%" % (lab, load()), flush=True)
case("string (HARP)", "HARP", ks)
case("string + buzz (SITAR)", "SITAR", ks)
case("string + body (GONG HARP)", "GONG HARP", ks)
case("gong struck (BLOOM GONG)", "BLOOM GONG", ks)
case("gong bowed (BOWED GONG)", "BOWED GONG", ks, press=80)
case("bar struck (VIBES)", "VIBES", ks)
case("bowl struck (STRUCKBOWL)", "STRUCKBOWL", ks)
case("glass bowed (GLASS HARP)", "GLASS HARP", ks, press=80)
case("drum patch (808 BASS)", "808 BASS", ks)
cc(123, 0); o.send(mido.Message("program_change", channel=0, program=NAMES.index("HARP")))
