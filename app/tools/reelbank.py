#!/usr/bin/env python3
"""A bank of the person's own reels, as the web page loads it into the FM-1's spare flash. This file is the format's
reference: the C reader (dsp/) and the page's JavaScript writer are tested against it, byte for byte. The format is
written up in docs/REELS-FORMAT.md.
  reelbank.py build OUT.bank [--w3] NAME=FILE.wav[:rate[:bits]] ...   (rate 1..3, bits 8, 6, 5 or 4; needs numpy, ffmpeg)
  reelbank.py check IN.bank [--w3]       the slots, or the rule that fails
  reelbank.py flash IN.bank FLASH.img [--w3]   the bank laid on the windows of a 1 MiB image (made, 0xFF, if none)
  reelbank.py film N [OUT.bank]          film N's own samples as a reel (and as slot 0 of a bank)
      [--rate R] [--shift S]             ... decimated to rate R (the mean of R samples), its steps >> S
      [--expect OUT.mu]                  ... and the samples the bank's slot 0 decodes to, as mu-law bytes
      [--run-end]                        ... its last block moved to end (with its four bytes) at the first run's end
  reelbank.py break IN.bank OUT.bank RULE   a bank that breaks that rule and no other (for the checkers' tests)
  reelbank.py crafted KIND OUT.bank      a bank for the checkers' work: hostile, alike or crowded (see crafted())
  reelbank.py fixtures DIR               what web/reels/bank.js is tested against (needs numpy): see fixtures()
  reelbank.py table                      seconds that fit, rate 1..3 by bits 8, 6, 5, 4, from the films' own sound"""
import functools, os, re, struct, sys, zlib
from dataclasses import dataclass, field
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tapepack

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RATE = 44117.6 / 3                   # the films' rate, and so a divisor 1's
HEAD, SLOTS, SLOT = 16, 8, 88
FIRST = HEAD + SLOTS * SLOT          # 720: the first byte after the header
MAGIC, VERSION = b"BLRB", 1
HOLE = (0xF00, 0xF08)                # bytes of every sector of W2 and W0 that are not ours
RULES = ["magic", "version", "crc", "length", "rate", "slices0", "slices17", "starts", "table", "block", "straddle", "shift",
         "slots", "name", "start0", "tablerun", "low", "step", "alias"]

@dataclass
class Reel:
    name: str                        # capitals, digits, spaces; 10 at most
    mulaw: bytes                     # the samples, as tools/reels.py makes them
    rate: int                        # the divisor: 1, 2, 3
    shift: int                       # 0..4: the steps stored are the mu-law steps >> shift
    slices: list = field(default_factory=lambda: [0])   # starts in samples: the first 0, rising

def RUNS(w3=False):
    """(logical start, length, flash offset) of every stretch that is one piece of flash, in the order the bank fills them"""
    runs, at = [], 0
    def add(n, flash):
        nonlocal at
        runs.append((at, n, flash)); at += n
    add(11 * 4096, 0x97000)                                  # W1
    if w3:
        add(2 * 4096, 0xDE000)                               # W3
    for base, sectors in ((0xE5000, 23), (0x93000, 4)):      # W2, then W0: a hole in every sector
        add(HOLE[0], base)
        for i in range(1, sectors):                          # from one hole to the next
            add(4096 - HOLE[1] + HOLE[0], base + i * 4096 - 4096 + HOLE[1])
        add(4096 - HOLE[1], base + (sectors - 1) * 4096 + HOLE[1])
    return runs

def BANK_ROOM(w3=False):
    return sum(n for _, n, _ in RUNS(w3))

def _rows():                         # the films: name, first sample, samples, slices, first slice
    text = open(os.path.join(HERE, "reels.inc")).read()
    slices = [int(x) for x in re.findall(r"\d+", re.search(r"TAPE_SLICE\[\] = \{([^}]*)\}", text).group(1))]
    return [(m[0], int(m[1]), int(m[2]), int(m[3]), int(m[4])) for m in
            re.findall(r'\{"([^"]*)", (\d+), (\d+), (\d+), (\d+)\}', text.split("REELS[]")[1])], slices, text

@functools.lru_cache(maxsize=None)
def _films_mulaw():
    rows, slices, text = _rows()
    return tapepack.unpack(*tapepack.read_packed(text))

def film(n):
    """film n as a Reel: its own samples, rate 1, shift 0, its own slices"""
    rows, slices, text = _rows()
    name, a, cnt, ns, first = rows[n]
    mu = _films_mulaw()
    return Reel(name, mu[a:a + cnt], 1, 0, slices[first:first + ns])

@functools.lru_cache(maxsize=None)
def _pack(mu, shift):                # one block's mu-law bytes (the last: short) -> its packed bytes
    o = [tapepack.order(x) for x in mu]
    return tapepack.pack_block(o + [o[-1]] * (tapepack.BLOCK - len(o)), shift)

def _blocks(r):
    return [_pack(bytes(r.mulaw[b:b + tapepack.BLOCK]), r.shift) for b in range(0, len(r.mulaw), tapepack.BLOCK)]

def _valid(r):
    if not re.fullmatch(r"[A-Z0-9 ]{0,10}", r.name): raise ValueError("name %r" % r.name)
    if r.rate not in (1, 2, 3): raise ValueError("rate %d" % r.rate)
    if not 0 <= r.shift <= 4: raise ValueError("shift %d" % r.shift)
    if not r.mulaw: raise ValueError("a reel with no samples")
    s = r.slices
    if not 1 <= len(s) <= 16 or s[0] != 0 or any(b <= a for a, b in zip(s, s[1:])) or s[-1] >= len(r.mulaw):
        raise ValueError("slices %r" % (s,))

def build(reels, w3=False):
    """the bank's logical bytes. Tables first, then the blocks in order; an item (a block and the four bytes the reader
    looks ahead) that would cross the end of a run starts the next run."""
    reels = list(reels) + [None] * (SLOTS - len(reels))
    if len(reels) > SLOTS: raise ValueError("more than %d reels" % SLOTS)
    for r in reels:
        if r: _valid(r)
    runs, room = RUNS(w3), BANK_ROOM(w3)
    blocks = [_blocks(r) if r else [] for r in reels]
    pos = FIRST
    def place(n):                    # where an item of n bytes goes; past the room it just goes on (to say by how much)
        nonlocal pos
        for a, ln, _ in runs:
            if a <= pos < a + ln and pos + n > a + ln:
                pos = a + ln         # across this run's end: the next run's start
        if pos < room and pos + n > room:
            pos = room
        at, pos = pos, pos + n
        return at
    tables = [place(4 * len(b)) if b else 0 for b in blocks]
    offs = [[place(len(x) + 4) for x in b] for b in blocks]
    if pos > room:
        raise ValueError("too big by %d bytes" % (pos - room))
    bank = bytearray(pos)
    for i, r in enumerate(reels):
        if not r: continue
        for j, (o, x) in enumerate(zip(offs[i], blocks[i])):
            bank[o:o + len(x)] = x
            bank[tables[i] + 4 * j:tables[i] + 4 * j + 4] = struct.pack("<I", o)
        s = r.slices + [0] * (16 - len(r.slices))
        bank[HEAD + i * SLOT:HEAD + (i + 1) * SLOT] = (r.name.ljust(10).encode() + bytes([r.rate, len(r.slices)]) +
            struct.pack("<II16I", len(r.mulaw), tables[i], *s) + bytes(4))
    bank[0:16] = MAGIC + bytes([VERSION, SLOTS, 0, 0]) + struct.pack("<I", pos) + bytes(4)
    return _seal(bank)

def _seal(bank):                     # the length field and the CRC, set from the bytes
    bank[8:12] = struct.pack("<I", len(bank))
    bank[12:16] = struct.pack("<I", zlib.crc32(bytes(bank[16:])))
    return bytes(bank)

def check(bank, w3=False):
    """the slots (a Reel, or None for an empty one), or ValueError naming the rule that fails. Tables and blocks do not
    overlap or repeat, so their bytes add up to no more than the bank's after its header: that bounds the work (a bank
    sharing one block among a table's entries, or a table among slots, would be decoded over and over). The cheap rules
    first: the header, the CRC, every slot and its table, before any block is decoded."""
    runs, room = RUNS(w3), BANK_ROOM(w3)
    def run_of(x):
        return next(i for i, (a, n, _) in enumerate(runs) if a <= x < a + n)
    if len(bank) < FIRST or bank[0:4] != MAGIC: raise ValueError("magic")
    if bank[4] != VERSION: raise ValueError("version")
    if bank[5] != SLOTS: raise ValueError("slots")
    length, crc = struct.unpack("<II", bank[8:16])
    if not FIRST <= length <= room: raise ValueError("length %d (room %d)" % (length, room))
    if len(bank) < length or zlib.crc32(bytes(bank[16:length])) != crc: raise ValueError("crc")
    body, taken, spent = bytes(bank[:length]), [None] * SLOTS, 0
    def spend(n, where):
        nonlocal spent
        spent += n
        if spent > length - FIRST:
            raise ValueError("%s: tables and blocks overlap (%d bytes of them, %d after the header)" % (where, spent, length - FIRST))
    for i in range(SLOTS):
        s = bank[HEAD + i * SLOT:HEAD + (i + 1) * SLOT]
        rate, ns = s[10], s[11]
        if rate == 0: continue
        n, table, *st = struct.unpack("<II16I", s[12:84])
        if rate > 3: raise ValueError("slot %d: rate %d" % (i, rate))
        if any(c not in b"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 " for c in s[0:10]): raise ValueError("slot %d: name" % i)
        if not 1 <= ns <= 16: raise ValueError("slot %d: slices %d" % (i, ns))
        st = st[:ns]
        if n < 1 or st[0] != 0 or any(b <= a for a, b in zip(st, st[1:])) or st[-1] >= n:
            raise ValueError("slot %d: starts" % i)
        nb = (n + 255) // 256
        if not FIRST <= table < length: raise ValueError("slot %d: table outside [%d, length)" % (i, FIRST))
        if table + 4 * nb > length: raise ValueError("slot %d: table past the length" % i)
        if run_of(table) != run_of(table + 4 * nb - 1): raise ValueError("slot %d: table across a run's end" % i)
        spend(4 * nb, "slot %d" % i)
        taken[i] = (s, rate, n, table, nb, st)
    out = []
    for i, t in enumerate(taken):
        if t is None:
            out.append(None); continue
        s, rate, n, table, nb, st = t
        mu, shift = bytearray(), None
        for j in range(nb):
            at = struct.unpack("<I", body[table + 4 * j:table + 4 * j + 4])[0]
            if not FIRST <= at < length: raise ValueError("slot %d block %d: outside [%d, length)" % (i, j, FIRST))
            if body[at] >> 5 > 4: raise ValueError("slot %d block %d: shift %d" % (i, j, body[at] >> 5))
            try:
                x, end = tapepack.decode_block(body, at)
            except ValueError as e:
                if "step" in str(e): raise ValueError("slot %d block %d: %s" % (i, j, e))
                raise ValueError("slot %d block %d: past the length" % (i, j))
            if end + 4 > length: raise ValueError("slot %d block %d: past the length" % (i, j))
            if run_of(at) != run_of(end + 3): raise ValueError("slot %d block %d: straddles the end of a run" % (i, j))
            spend(end - at + 4, "slot %d block %d" % (i, j))
            mu += x; shift = body[at] >> 5 if shift is None else shift
        out.append(Reel(s[0:10].decode().rstrip(), bytes(mu[:n]), rate, shift, st))
    return out

def to_flash(bank, w3=False):
    """(flash offset, bytes) pieces that write the bank, the header's last"""
    body, head = [], []
    for a, n, f in RUNS(w3):
        if a >= len(bank): break
        e = min(a + n, len(bank))
        for lo, hi, dst in ((max(a, FIRST), e, body), (a, min(e, FIRST), head)):
            if lo < hi: dst.append((f + lo - a, bank[lo:hi]))
    return body + head

def _ulaw(x):                        # tools/reels.py's G.711
    import numpy as np
    v = np.clip(np.round(np.abs(x) * 32124), 0, 32124).astype(np.int64) + 0x84
    e = np.floor(np.log2(v)).astype(np.int64) - 7
    m = (v >> (e + 3)) & 15
    return (~((np.where(x < 0, 0x80, 0)) | (e << 4) | m) & 0xFF).astype(np.uint8)

def _auto_slices(x, rate, most=16):  # tools/reels.py's silence rule, at the reel's own rate
    import numpy as np
    w = max(1, int(rate * 0.01))
    env = np.sqrt(np.convolve(x * x, np.ones(w) / w, "same"))
    quiet = env < max(env.max() * 0.045, 1e-4)
    cuts, i, n, gap = [0], 0, len(x), int(rate * 0.11)
    while i < n:
        if quiet[i]:
            j = i
            while j < n and quiet[j]:
                j += 1
            if j - i >= gap and j < n and i > 0:
                cuts.append(max(0, j - int(rate * 0.012)))
            i = j
        else:
            i += 1
    while len(cuts) > most:
        d = np.diff(cuts)
        cuts.pop(int(np.argmin(d)) + 1)
    return [int(c) for c in cuts]

def from_wav(path, rate, shift, slices="auto", name=None):
    """a Reel from a sound file, resampled as tools/reels.py does (ffmpeg: mono, high-passed at 90 Hz, low-passed,
    to the films' rate divided by `rate`), normalised to 0.97. slices: "auto" (its silence rule) or seconds."""
    import subprocess
    import numpy as np
    sr = RATE / rate
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-af",
                                   "highpass=f=90,lowpass=f=%d" % min(6400, int(0.45 * round(sr))), "-ar", "%d" % round(sr), "-f", "f32le", "-"])
    x = np.frombuffer(raw, dtype=np.float32).astype(np.float64)
    x = x / max(1e-9, np.abs(x).max()) * 0.97
    cuts = _auto_slices(x, sr) if slices == "auto" else [int(s * sr) for s in slices]
    if name is None:
        name = re.sub(r"[^A-Z0-9 ]", "", os.path.splitext(os.path.basename(path))[0].upper())[:10].strip() or "REEL"
    return Reel(name, bytes(_ulaw(x)), rate, shift, cuts)

def film_reel(n, rate=1, shift=0):
    """film n as a Reel at a slower rate (its own audio decimated: the mean of `rate` samples) and a shift"""
    r = film(n)
    mu = _decimate(r.mulaw, rate) if rate > 1 else r.mulaw
    return Reel(r.name, mu, rate, shift, [x // rate for x in r.slices])

def at_run_end(bank, w3=False):
    """the bank with slot 0's last block moved so that it and its four bytes end on the first run's last byte (the
    bank grows to there): the reader's look ahead then touches the run's last byte and no further"""
    b = bytearray(bank)
    n, table = struct.unpack("<II", b[HEAD + 12:HEAD + 20])
    j = (n + 255) // 256 - 1
    a = struct.unpack("<I", b[table + 4 * j:table + 4 * j + 4])[0]
    blk = bytes(b[a:tapepack.decode_block(bytes(b), a)[1]])
    end = RUNS(w3)[0][1]
    at = end - 4 - len(blk)
    if at < len(b): raise ValueError("the bank already reaches past the first run")
    b += bytes(end - len(b))
    b[at:at + len(blk)] = blk
    b[table + 4 * j:table + 4 * j + 4] = struct.pack("<I", at)
    return _seal(b)

def _break(bank, rule, w3=False):
    b = bytearray(bank)
    length = struct.unpack("<I", b[8:12])[0]
    slot = lambda i: HEAD + i * SLOT
    i0 = next(i for i in range(SLOTS) if b[slot(i) + 10])           # the first slot that has a reel
    table = struct.unpack("<I", b[slot(i0) + 16:slot(i0) + 20])[0]
    if rule == "magic": b[0:4] = b"BLRX"
    elif rule == "version": b[4] = 2
    elif rule == "length":
        b[8:12] = struct.pack("<I", BANK_ROOM(w3) + 1)
        b += bytes(BANK_ROOM(w3) + 1 - len(b))
        b[12:16] = struct.pack("<I", zlib.crc32(bytes(b[16:])))
        return bytes(b)
    elif rule == "slots": b[5] = 9
    elif rule == "name": b[slot(i0)] = 0xE9                          # (not an ASCII byte at all)
    elif rule == "start0": b[slot(i0) + 11] = 2; b[slot(i0) + 20:slot(i0) + 28] = struct.pack("<II", 1, 2)
    elif rule == "tablerun":         # the table starts 4 bytes before the end of the first run
        end = RUNS(w3)[0][1]
        b[slot(i0) + 16:slot(i0) + 20] = struct.pack("<I", end - 4)
        b += bytes(max(0, end - 4 + 4 * ((struct.unpack("<I", b[slot(i0) + 12:slot(i0) + 16])[0] + 255) // 256) - len(b)))
    elif rule == "low": b[table:table + 4] = struct.pack("<I", FIRST - 4)
    elif rule == "step":             # shift 0, predictor 3, k 0, the escape with z 511: step -128
        a = struct.unpack("<I", b[table:table + 4])[0]
        b[a:a + 6] = bytes([0x18, 255, 255, 255, 255, 0x80])
    elif rule == "rate": b[slot(i0) + 10] = 4
    elif rule == "slices0": b[slot(i0) + 11] = 0
    elif rule == "slices17": b[slot(i0) + 11] = 17
    elif rule == "starts": b[slot(i0) + 11] = 2; b[slot(i0) + 24:slot(i0) + 28] = bytes(4)
    elif rule == "table": b[slot(i0) + 16:slot(i0) + 20] = struct.pack("<I", length)
    elif rule == "block": b[table:table + 4] = struct.pack("<I", length)
    elif rule == "shift": a = struct.unpack("<I", b[table:table + 4])[0]; b[a] = (b[a] & 31) | (5 << 5)
    elif rule == "straddle":         # the reel's first block copied to just before the end of the first run past the bank
        a = struct.unpack("<I", b[table:table + 4])[0]
        blk = bytes(b[a:tapepack.decode_block(bytes(b), a)[1]])
        end = next(a + n for a, n, _ in RUNS(w3) if a + n - 2 >= length)
        at = end - 2
        if at + len(blk) + 4 > BANK_ROOM(w3): raise ValueError("no room to move a block across a run's end")
        b += bytes(at + len(blk) + 4 - len(b))
        b[at:at + len(blk)] = blk
        b[table:table + 4] = struct.pack("<I", at)
    elif rule == "alias":            # an empty slot made a copy of the first: two reels on one table and its blocks
        j = next(i for i in range(SLOTS) if not b[slot(i) + 10])
        b[slot(j):slot(j) + SLOT] = b[slot(i0):slot(i0) + SLOT]
    elif rule != "crc": raise ValueError("no rule %r" % rule)
    b[8:12] = struct.pack("<I", len(b))
    b[12:16] = struct.pack("<I", zlib.crc32(bytes(b[16:])) ^ (1 if rule == "crc" else 0))
    return bytes(b)

def break_rule(bank, rule, w3=False):
    """the bank with exactly one rule of the format broken (the CRC right unless the rule is "crc")"""
    return _break(bank, rule, w3)

def crafted(kind, w3=False):
    """banks for the check's work, counted in blocks decoded:
      hostile  45,053 bytes that every rule but the sizes' takes: eight slots on one table of 10,818 entries, all
               pointing at one block of escape codes (86,544 blocks to decode without that rule; refused before any)
      alike    the most blocks a bank the rules take can make a checker decode: one reel whose table points every
               entry at one block of 33 bytes, the bank as long as the sizes' rule then asks (3,773 blocks)
      crowded  an honest bank with as many blocks as fit: the films' sound at a third of their rate and 4 bits, in 8
               reels as long as they can be (the check's most work from a bank that is what it says)"""
    def sealed(b, nslots, name, n, table):
        for i in range(nslots):
            b[HEAD + i * SLOT:HEAD + (i + 1) * SLOT] = (name.ljust(10).encode() + bytes([1, 1]) +
                struct.pack("<II16I", n, table, *([0] * 16)) + bytes(4))
        b[0:8] = MAGIC + bytes([VERSION, SLOTS, 0, 0])
        return _seal(b)
    if kind == "hostile":
        bits = ("1" * 24 + "0" * 9) * tapepack.BLOCK                # every sample the escape, z 0: predictor 3's guess
        blk = bytes([3 << 3]) + bytes(int(bits[i:i + 8], 2) for i in range(0, len(bits), 8))
        nent = (RUNS(w3)[0][1] - FIRST - len(blk) - 4) // 4
        b = bytearray(FIRST) + struct.pack("<I", FIRST + 4 * nent) * nent + blk + bytes(4)
        return sealed(b, SLOTS, "HOSTILE", tapepack.BLOCK * nent, FIRST)
    if kind == "alike":
        blk = tapepack.pack_block([128] * tapepack.BLOCK, 0)        # 256 codes of one bit: the shortest block
        nent = (BANK_ROOM(w3) - FIRST) // (4 + len(blk) + 4)
        b = bytearray(FIRST) + struct.pack("<I", FIRST + 4 * nent) * nent + blk + bytes(4)
        b += bytes(FIRST + nent * (4 + len(blk) + 4) - len(b))
        return sealed(b, 1, "ALIKE", tapepack.BLOCK * nent, FIRST)
    if kind == "crowded":
        rows = _rows()[0]
        mu = _films_mulaw()
        stream = _decimate(b"".join(mu[a:a + n] for _, a, n, _, _ in rows), 3) * 4
        def reels(k):                # k blocks a reel, each block where it lies in the stream (so packed once)
            return [Reel("CROWD%d" % i, stream[i * 256 * k:(i + 1) * 256 * k], 3, 4) for i in range(SLOTS)]
        def fits(k):
            try: build(reels(k), w3); return True
            except ValueError as e:
                if "too big" in str(e): return False
                raise
        lo, hi = 1, 2
        while fits(hi): lo, hi = hi, 2 * hi
        while hi - lo > 1:
            mid = (lo + hi) // 2
            lo, hi = (mid, hi) if fits(mid) else (lo, mid)
        return build(reels(lo), w3)
    raise ValueError("no kind %r" % kind)

def _decimate(mu, k):                # the films' own decoded audio, k times slower: the mean of k samples
    lin = [tapepack.lin_of(tapepack.order(b)) for b in mu]
    return bytes(tapepack.byte_of(tapepack.ord_of(sum(lin[i:i + k]) // k)) for i in range(0, len(lin) - k + 1, k))

def fixtures(d):
    """what tests/bank_js_test.mjs compares the JavaScript with, written to the folder d: films.json (each film's mu-law
    as hex and its slices); banks.json (banks of mixed rates and shifts, each with the reels it was built from and its
    bank file, and a build that is too big with by how much); slices.json (the silence rule's cuts on two films' sound,
    as 32-bit floats in x_N.f32); ulaw_in.f32 and ulaw_out.bin (10,000 random samples and their mu-law bytes)."""
    import json
    import numpy as np
    os.makedirs(d, exist_ok=True)
    rows = _rows()[0]
    films = [film(n) for n in range(len(rows))]
    save = lambda name, obj: json.dump(obj, open(os.path.join(d, name), "w"))
    save("films.json", [{"name": f.name, "mulaw": f.mulaw.hex(), "slices": f.slices} for f in films])
    def reel_json(r):
        return r and {"name": r.name, "mulaw": r.mulaw.hex(), "rate": r.rate, "shift": r.shift, "slices": r.slices}
    mixes = [
        ([film_reel(0), None, film_reel(1, 2, 4), film_reel(2, 3, 2), None, film_reel(4), None, film_reel(5, 2, 1)], False),
        ([film_reel(3, 1, 3), film_reel(5, 3, 0), Reel("A1 B2", films[0].mulaw[:1000], 2, 1, [0, 100, 999]),
          Reel("", films[1].mulaw[:256], 1, 4, [0]), Reel("LAST ONE", films[2].mulaw[:257], 3, 2, [0, 256]),
          film_reel(4, 2, 3)], False),
        ([film_reel(0, 1, 2), film_reel(1, 1, 3), film_reel(2, 2, 0), film_reel(3, 3, 1)], True),
        ([film_reel(5)], False)]
    banks = []
    for i, (reels, w3) in enumerate(mixes):
        name = "mix%d.bank" % i
        open(os.path.join(d, name), "wb").write(build(reels, w3))
        banks.append({"file": name, "w3": w3, "reels": [reel_json(r) for r in reels]})
    big = [Reel("BIG", (films[0].mulaw + films[1].mulaw + films[2].mulaw + films[3].mulaw)[:int(20 * RATE)], 1, 0, [0])]
    try:
        build(big)
    except ValueError as e:
        by = int(re.search(r"too big by (\d+)", str(e)).group(1))
    save("banks.json", {"banks": banks, "toobig": {"reels": [reel_json(r) for r in big], "by": by}})
    cases = []
    for n, rate, most in ((0, RATE, 16), (0, RATE, 4), (3, RATE / 2, 16), (5, RATE / 3, 16)):
        mu = films[n].mulaw
        x = np.array([tapepack.lin_of(tapepack.order(b)) for b in mu], dtype=np.float32) / np.float32(32768)
        name = "x_%d_%d.f32" % (n, len(cases))
        x.tofile(os.path.join(d, name))
        cases.append({"file": name, "rate": rate, "most": most, "cuts": _auto_slices(x.astype(np.float64), rate, most)})
    rng = np.random.default_rng(1)
    for most in (16, 5):             # bursts and pauses of every length: more cuts than a film has, and the closest joined
        x = np.concatenate([np.concatenate([rng.uniform(-.8, .8, int(RATE * rng.uniform(.05, .4))) * (1 + i % 3) / 3,
                                            rng.uniform(-.001, .001, int(RATE * rng.uniform(.06, .3)))]) for i in range(24)])
        x = x.astype(np.float32)
        x.tofile(os.path.join(d, "x_burst_%d.f32" % most))
        cases.append({"file": "x_burst_%d.f32" % most, "rate": RATE, "most": most,
                      "cuts": _auto_slices(x.astype(np.float64), RATE, most)})
    save("slices.json", cases)
    x = np.concatenate([rng.uniform(-1, 1, 9090), rng.uniform(-1, 1, 500) ** 5, rng.uniform(-1.3, 1.3, 400),
                        [0.0, 1.0, -1.0, 1e-9, -1e-9, 0.5 / 32124, 1.5 / 32124, 32123.5 / 32124, 2.0, -2.0]]).astype(np.float32)
    x.tofile(os.path.join(d, "ulaw_in.f32"))
    open(os.path.join(d, "ulaw_out.bin"), "wb").write(_ulaw(x.astype(np.float64)).tobytes())
    assert len(x) == 10000

def table(w3=False):
    """seconds of the films' sound that fit, by rate (down) and bits (across), measured by build. The six films joined
    (and, where they run out, joined again) are cut into 8 equal reels; a rate's sound is the films' own, decimated
    (the mean of k samples: a plain low-pass)."""
    rows = _rows()[0]
    mu = _films_mulaw()
    films = b"".join(mu[a:a + n] for _, a, n, _, _ in rows)
    print("seconds that fit in %d B; bits 8, 6, 5, 4" % BANK_ROOM(w3))
    for k in (1, 2, 3):
        stream = (_decimate(films, k) if k > 1 else films) * 4
        line = []
        for bits in (8, 6, 5, 4):
            def fits(n):
                size = -(-n // SLOTS)
                rs = [Reel("T", stream[i:min(i + size, n)], k, 8 - bits) for i in range(0, n, size)]
                try: build(rs, w3); return True
                except ValueError as e:
                    if "too big" in str(e): return False
                    raise
            lo, hi = 0, len(stream)
            while hi - lo > 64:
                mid = (lo + hi) // 2
                if fits(mid): lo = mid
                else: hi = mid
            line.append("%5.1f s" % (lo / (RATE / k)))
        print("rate 1/%d:  %s" % (k, "   ".join(line)))

def main(a):
    w3 = "--w3" in a
    a = [x for x in a if x != "--w3"]
    if a[0] == "build":
        reels = []
        for arg in a[2:]:
            name, rest = arg.split("=", 1)
            f = rest.split(":")
            reels.append(from_wav(f[0], int(f[1]) if len(f) > 1 else 1, 8 - int(f[2]) if len(f) > 2 else 0, name=name.upper()))
        open(a[1], "wb").write(build(reels, w3))
    elif a[0] == "check":
        for i, r in enumerate(check(open(a[1], "rb").read(), w3)):
            print(i, "empty" if r is None else "%-10s rate %d shift %d %d samples, %d slices" % (r.name, r.rate, r.shift, len(r.mulaw), len(r.slices)))
    elif a[0] == "flash":
        img = bytearray(open(a[2], "rb").read()) if os.path.exists(a[2]) else bytearray(b"\xff" * (1 << 20))
        for off, data in to_flash(open(a[1], "rb").read(), w3): img[off:off + len(data)] = data
        open(a[2], "wb").write(img)
    elif a[0] == "film":
        opt = lambda k, d=None: a[a.index(k) + 1] if k in a else d
        r = film_reel(int(a[1]), int(opt("--rate", 1)), int(opt("--shift", 0)))
        print(r.name, len(r.mulaw), "samples, slices", r.slices)
        if len(a) > 2 and not a[2].startswith("--"):
            bank = build([r], w3)
            if "--run-end" in a: bank = at_run_end(bank, w3)
            open(a[2], "wb").write(bank)
            if opt("--expect"): open(opt("--expect"), "wb").write(check(bank, w3)[0].mulaw)
    elif a[0] == "break":
        open(a[2], "wb").write(break_rule(open(a[1], "rb").read(), a[3], w3))
    elif a[0] == "crafted":
        open(a[2], "wb").write(crafted(a[1], w3))
    elif a[0] == "fixtures":
        fixtures(a[1])
    elif a[0] == "table":
        table(w3)
    else:
        sys.exit(__doc__)

if __name__ == "__main__":
    main(sys.argv[1:])
