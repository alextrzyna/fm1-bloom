#!/usr/bin/env python3
"""What the FM-1's processor takes for an operation: cycles a round of small loops (a float add, multiply, divide, a
load, a store, a branch ...), the least of five runs each. Needs a measuring build with cache RAM: BLOOM_PROF
defined in dsp/res.h and cache_ram_ways = 2 in fm1.toml. Found with it (2026-12): arithmetic is cheap (a multiply 1
to 2 cycles, a divide about 4), a load or a store with its address some 6, the cache RAM no faster than the rest;
a loop split in passes over a buffer is slower than one pass, for the loads and stores it adds."""
import time, mido
i = mido.open_input(next(n for n in mido.get_input_names() if "FM" in n)); o = mido.open_output(next(n for n in mido.get_output_names() if "FM" in n))
LAB = ["empty round", "load + fadd", "fmul", "fdiv + fadd", "fsqrt + fadd", "CACHE RAM load + fadd", "branch, random (+lcg)", "branch, never (+lcg)", "load + fmax", "load, fmul, to int", "int16 load, to float, fadd", "tanh (+mul, add)", "2 fmul + fadd + load", "fmul + CACHE RAM store", "wrapping counter + load + fadd", "fmul + store"]
for attempt in range(3):
    while i.poll(): pass
    o.send(mido.Message("control_change", control=117, value=127)); t = time.time(); got = None
    while time.time() - t < 3 and not got:
        m = i.poll()
        if m and m.type == "sysex" and len(m.data) >= 35 and m.data[2] == 0x51:
            d = m.data[3:]; got = [(d[2 * k] << 7) | d[2 * k + 1] for k in range(16)]
        time.sleep(0.002)
    if got: break
if not got: raise SystemExit("no answer")
cyc = [g / 24.0 * 360.0 / 4096.0 for g in got]      # cycles a round at 360 MHz
for k, c in enumerate(cyc): print("%-32s %6.1f cycles a round   %+6.1f over the empty round" % (LAB[k], c, c - cyc[0]))
