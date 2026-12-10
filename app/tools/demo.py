#!/usr/bin/env python3
"""A short piece that shows BLOOM's three models. Written as (seconds, MIDI bytes) events.
  demo.py --script OUT.txt   a script for the host simulator (records demo.wav)
  demo.py --play             plays it on the FM-1 over USB MIDI (needs mido, python-rtmidi)"""
import sys, time

ev = []
def at(t, *b): ev.append((t, bytes(b)))
def note(t, n, v, dur): at(t, 0x90, n, v); at(t + dur, 0x80, n, 0)
def patch(t, p): at(t, 0xB0, 123, 0); at(t + 0.05, 0xC0, p - 1)

t = 0.3
# 0. the gong under a bow: two notes held, and the keys leaned on until the gong roars, then let back
patch(t, 17); t += 0.3
note(t, 31, 100, 24.0); note(t + 3.0, 38, 100, 21.0)
for i in range(100):
    p = min(1.0, i / 55.0) if i < 70 else max(0.0, (100 - i) / 30.0)
    at(t + 5.0 + i * 0.17, 0xD0, int(127 * p))
t += 28.0
# 1. struck bowls into FRACTURE: the repeats wander in time and come back at fifths and octaves
patch(t, 20); t += 0.3
for i, (n, v) in enumerate(((57, 127), (64, 120), (60, 127), (69, 115), (52, 127), (62, 120))):
    note(t + i * 2.3, n, v, 2.0)
t += 18.0
# 2. strings standing on a gong: the phrase leaves the body under it ringing
patch(t, 19); t += 0.3
tune = (45, 52, 57, 60, 64, 67, 64, 60, 57, 52, 45, 57)
for i, n in enumerate(tune): note(t + i * 0.42, n, 80 + 47 * (i % 3 == 0), 0.8)
t += len(tune) * 0.42 + 5.0
# 3. a bowed bowl chord, frozen in the room; then a bending string played over it; then the room let go
patch(t, 2); t += 0.3
for i, n in enumerate((57, 64, 69)): note(t + 1.2 * i, n, 90, 7.0 - 1.2 * i)
at(t + 6.5, 0xB0, 66, 127); t += 7.6
patch(t, 3); t += 0.3
for i, (n, v) in enumerate(((57, 127), (60, 60), (64, 127), (62, 70), (60, 127), (57, 60), (52, 127), (57, 127))):
    note(t + i * 0.8, n, v, 1.2)
t += 8 * 0.8 + 2.0
at(t, 0xB0, 66, 0); t += 5.0
# 4. the tam-tam, to end
patch(t, 6); t += 0.3
note(t, 28, 127, 9.0); t += 10.0
ev.sort(key=lambda e: e[0])

if len(sys.argv) > 2 and sys.argv[1] == "--script":
    out, now = ["wait 600", "wav demo.wav"], 0.0
    for tm, b in ev:
        ms = int(round((tm - now) * 1000))
        if ms > 0: out.append("wait %d" % ms); now += ms / 1000.0
        out.append("midi " + " ".join("%02X" % x for x in b))
    out += ["wait 500", "wavstop"]
    open(sys.argv[2], "w").write("\n".join(out) + "\n")
elif len(sys.argv) > 1 and sys.argv[1] == "--play":
    import mido
    port = mido.open_output(next(n for n in mido.get_output_names() if "FM" in n))
    start = time.time()
    for tm, b in ev:
        while time.time() - start < tm: time.sleep(0.002)
        port.send(mido.Message.from_bytes(b))
    port.send(mido.Message("control_change", control=123, value=0))
else:
    print(__doc__)
