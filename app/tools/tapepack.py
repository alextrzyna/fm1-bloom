#!/usr/bin/env python3
"""TAPE's reels packed without loss: tools/reels.py's 8-bit mu-law, about a quarter smaller (dsp/tape.c unpacks a
block of 256 samples when a voice reaches it, so a slice still plays from anywhere, forwards or backwards).

A block stands alone. Its first byte is (shift << 5) | (predictor << 3) | k (shift 0 for the films: with shift s the samples are the steps >> s, and a step v stands for (v << s) + half a step; see docs/REELS-FORMAT.md); then, most significant bit first, one Rice code a
sample: z >> k ones and a zero, then z's low k bits (24 ones: z follows whole, in 9 bits); z is the zigzag of what
is left when the predictor's guess is taken off. Guess and sample are counted in mu-law's 256 steps put in the
order of their loudness (0: the loudest negative .. 255: the loudest positive); the guess is made from the two
samples before, as plain numbers (0 at a block's start): 0 the last one, 1 the line through both, 2 that line
damped, 3 silence.
  tapepack.py reels.inc                    packs the TAPE_DATA of a reels.inc written before this, in place
  tapepack.py --unpack reels.inc OUT.bin   the mu-law bytes a packed reels.inc holds, as this file unpacks them"""
import re, sys

BLOCK = 256

def lin_of(o):                       # a step's plain number
    m = o - 128 if o >= 128 else 127 - o
    v = ((((m & 15) << 3) + 0x84) << (m >> 4)) - 0x84
    return v if o >= 128 else -v

def ord_of(v):                       # the step a plain number falls on
    m = min(abs(v), 32124) + 0x84
    e = m.bit_length() - 8
    i = (e << 4) | ((m >> (e + 3)) & 15)
    return 128 + i if v >= 0 else 127 - i

def guess(p, x1, x2):
    return x1 if p == 0 else 2 * x1 - x2 if p == 1 else (15 * x1 - 7 * x2) >> 3 if p == 2 else 0

def order(b):                        # a mu-law byte -> its step
    u = ~b & 255
    return 128 + (u & 127) if not u & 128 else 127 - (u & 127)

def byte_of(o):
    u = (o - 128) if o >= 128 else (0x80 | (127 - o))
    return ~u & 255

def stood(v, s):                     # the step a coarse step v stands for (s: the shift)
    return min(255, (v << s) + ((1 << s) >> 1))

def block_codes(o, p, s=0):
    x1 = x2 = 0; z = []
    for v in o:
        r = v - (ord_of(guess(p, x1, x2)) >> s)
        z.append(2 * r if r >= 0 else -2 * r - 1)
        x2, x1 = x1, lin_of(stood(v, s))
    return z

def bits_of(z, k):
    return sum((q + 1 + k) if (q := v >> k) < 24 else 33 for v in z)

def pack_block(steps, shift=0):
    """one block: 256 steps (0..255, in order of loudness) -> its bytes. The first byte is
    (shift << 5) | (predictor << 3) | k; the samples are the steps >> shift. Predictor and k are the first
    of the smallest (p from 0, then k from 0), so every writer of this format makes the same bytes."""
    assert len(steps) == BLOCK and 0 <= shift <= 4
    o = [x >> shift for x in steps]
    best = None
    for p in range(4):
        z = block_codes(o, p, shift)
        for k in range(8):
            n = bits_of(z, k)
            if best is None or n < best[0]:
                best = (n, p, k, z)
    _, p, k, z = best
    acc, nb = 0, 0
    buf = bytearray([(shift << 5) | (p << 3) | k])
    for v in z:
        q = v >> k
        if q < 24:
            acc = (acc << (q + 1)) | ((1 << q) - 1) << 1; nb += q + 1
            acc = (acc << k) | (v & ((1 << k) - 1)); nb += k
        else:
            acc = (acc << 24) | 0xFFFFFF; nb += 24
            acc = (acc << 9) | v; nb += 9
        while nb >= 8:
            nb -= 8; buf.append((acc >> nb) & 255); acc &= (1 << nb) - 1
    if nb:
        buf.append((acc << (8 - nb)) & 255)
    return bytes(buf)

def pack(data):
    """-> (the packed bytes, each block's place in them)"""
    out, at = bytearray(), []
    for b in range(0, len(data), BLOCK):
        o = [order(x) for x in data[b:b + BLOCK]]
        o += [o[-1]] * (BLOCK - len(o))
        at.append(len(out)); out += pack_block(o, 0)
    return bytes(out), at

def decode_block(buf, at):
    """-> (the block's 256 mu-law bytes, where its bytes end); ValueError if the shift is over 4, a step falls outside 0..(255 >> shift), or buf ends first"""
    s, p, k = buf[at] >> 5, (buf[at] >> 3) & 3, buf[at] & 7
    if s > 4:
        raise ValueError("shift %d" % s)
    bp = (at + 1) * 8; x1 = x2 = 0; res = bytearray()
    def take(c):
        nonlocal bp
        v = 0
        for _ in range(c):
            if bp >> 3 >= len(buf):
                raise ValueError("block runs past the end")
            v = (v << 1) | ((buf[bp >> 3] >> (7 - (bp & 7))) & 1); bp += 1
        return v
    for _ in range(BLOCK):
        q = 0
        while q < 24 and take(1):
            q += 1
        z = take(9) if q == 24 else (q << k) | take(k)
        r = z >> 1 if not z & 1 else -((z + 1) >> 1)
        v = (ord_of(guess(p, x1, x2)) >> s) + r
        if not 0 <= v <= 255 >> s:
            raise ValueError("step %d out of range" % v)
        st = stood(v, s)
        res.append(byte_of(st)); x2, x1 = x1, lin_of(st)
    return bytes(res), (bp + 7) >> 3

def unpack_block(buf, at):
    """256 mu-law bytes of the block at buf[at], its shift honoured"""
    return decode_block(buf, at)[0]

def unpack(packed, at, n):
    """what dsp/tape.c does, for the check"""
    res = bytearray()
    for a in at:
        p, k = packed[a] >> 3, packed[a] & 7
        bp = (a + 1) * 8; x1 = x2 = 0
        def take(c):
            nonlocal bp
            v = 0
            for _ in range(c):
                v = (v << 1) | ((packed[bp >> 3] >> (7 - (bp & 7))) & 1 if (bp >> 3) < len(packed) else 0); bp += 1
            return v
        for _ in range(BLOCK):
            q = 0
            while q < 24 and take(1):
                q += 1
            z = take(9) if q == 24 else (q << k) | take(k)
            r = z >> 1 if not z & 1 else -((z + 1) >> 1)
            s = ord_of(guess(p, x1, x2)) + r
            res.append(byte_of(s)); x2, x1 = x1, lin_of(s)
    return bytes(res[:n])

def c_text(data):
    """the C for reels.inc: TAPE_PACK, and where its blocks start (TAPE_BASE every 16 blocks, TAPE_OFF from there)"""
    packed, at = pack(data)
    assert unpack(packed, at, len(data)) == bytes(data), "tapepack: the packed reels do not unpack to the same bytes"
    base = [at[i] for i in range(0, len(at), 16)]
    off = [a - base[i >> 4] for i, a in enumerate(at)]
    assert max(off) < 65536
    packed += bytes(8)               # (the reader looks a few bytes ahead)
    t = ["#define TAPE_LEN %du                 /* samples */" % len(data),
         "static const uint8_t TAPE_PACK[%d] = {" % len(packed)]
    t += [",".join(str(b) for b in packed[i:i + 32]) + "," for i in range(0, len(packed), 32)]
    t += ["};", "static const uint32_t TAPE_BASE[] = {%s};" % ", ".join(map(str, base)),
          "static const uint16_t TAPE_OFF[] = {%s};" % ", ".join(map(str, off))]
    return "\n".join(t) + "\n", len(packed) + 4 * len(base) + 2 * len(off)

def read_packed(text):
    def nums(name):
        i = text.index(name); j = text.index("{", i); k = text.index("};", j)
        return [int(x) for x in re.findall(r"\d+", text[j:k])]
    n = int(re.search(r"#define TAPE_LEN (\d+)u", text).group(1))
    packed, base, off = bytes(nums("TAPE_PACK[")), nums("TAPE_BASE[]"), nums("TAPE_OFF[]")
    return packed, [base[i >> 4] + o for i, o in enumerate(off)], n

if __name__ == "__main__" and len(sys.argv) > 3 and sys.argv[1] == "--unpack":   # the mu-law bytes, for tests/tape_pack.c
    open(sys.argv[3], "wb").write(unpack(*read_packed(open(sys.argv[2]).read())))
elif __name__ == "__main__":
    s = open(sys.argv[1]).read()
    i = s.index("static const uint8_t TAPE_DATA["); j = s.index("{", i); k = s.index("};", j)
    data = bytes(int(x) for x in re.findall(r"\d+", s[j:k]))
    text, n = c_text(data)
    open(sys.argv[1], "w").write(s[:i] + text + s[k + 3:])
    print("%d B of mu-law -> %d B packed (%.1f %%)" % (len(data), n, 100.0 * n / len(data)))
