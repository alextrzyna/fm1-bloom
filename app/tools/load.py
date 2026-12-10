#!/usr/bin/env python3
"""The connected FM-1's load running BLOOM: CPU % of one core, overruns, voices, with 8 notes held on each of the
16 factory patches (MIDI CC 119 asks the firmware for its figures)."""
import time
import mido

i_n = next(n for n in mido.get_input_names() if "FM" in n)
o_n = next(n for n in mido.get_output_names() if "FM" in n)

def stats(i, o):
    while i.poll():
        pass
    o.send(mido.Message("control_change", control=119, value=127))
    t = time.time()
    while time.time() - t < 1.5:
        m = i.poll()
        if m and m.type == "sysex" and tuple(m.data[:3]) == (0x7D, 0x42, 0x4C):
            return tuple(m.data[3:6])
        time.sleep(0.01)

with mido.open_input(i_n) as i, mido.open_output(o_n) as o:
    print("idle (cpu %, overruns, voices):", stats(i, o))
    for pc in range(16):
        o.send(mido.Message("program_change", program=pc))
        time.sleep(0.3)
        for k in range(8):
            o.send(mido.Message("note_on", note=40 + 3 * k, velocity=100))
        time.sleep(0.8)
        a = stats(i, o)
        o.send(mido.Message("control_change", control=123, value=0))
        time.sleep(0.2)
        print(f"patch {pc + 1}, 8 notes:", a)
    o.send(mido.Message("program_change", program=0))
