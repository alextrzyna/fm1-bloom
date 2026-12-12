#!/usr/bin/env python3
"""tools/reelbank.py, the reference of the reel bank format (docs/REELS-FORMAT.md): the packer still makes the films'
bytes, a shift coarsens as the format says, a bank builds and checks, and every rule of "no bank" is caught."""
import os, re, struct, sys, zlib
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(HERE, "tools"))
import tapepack, reelbank
from reelbank import Reel, RUNS, BANK_ROOM, build, check, to_flash, film, break_rule

def must_raise(f, word):
    try:
        f()
    except ValueError as e:
        assert word in str(e), "wanted %r in %r" % (word, str(e))
        return
    raise AssertionError("no ValueError (wanted %r)" % word)

# the films' packer is unchanged: the six films pack to the bytes in reels.inc
text = open(os.path.join(HERE, "reels.inc")).read()
packed, at, n = tapepack.read_packed(text)
mu = tapepack.unpack(packed, at, n)
c_text, _ = tapepack.c_text(mu)
assert c_text in text, "pack(films) is not the bytes in reels.inc"
assert tapepack.pack(mu)[0] == packed[:len(tapepack.pack(mu)[0])] and tapepack.pack(mu)[1] == at

# every shift: unpack_block gives the steps coarsened as the format says
film0 = film(0)
steps = [tapepack.order(x) for x in film0.mulaw[2560:2816]]
for s in range(5):
    blk = tapepack.pack_block(steps, s)
    assert blk[0] >> 5 == s
    want = bytes(tapepack.byte_of(tapepack.stood(o >> s, s)) for o in steps)
    assert tapepack.unpack_block(blk + bytes(4), 0) == want, "shift %d" % s
assert tapepack.pack_block(steps, 0) == tapepack.pack(film0.mulaw[2560:2816])[0]
rough = [(i * 37) % 256 for i in range(256)]            # noise: long codes, the escape
for s in range(5):
    assert tapepack.unpack_block(tapepack.pack_block(rough, s) + bytes(4), 0) == \
        bytes(tapepack.byte_of(tapepack.stood(o >> s, s)) for o in rough)

# a bank: film 0, an empty slot, film 1 at half rate and 4 bits, and more
def coarse(r):
    return bytes(tapepack.byte_of(tapepack.stood(tapepack.order(b) >> r.shift, r.shift)) for b in r.mulaw)

def half(r, rate, shift):                     # (not a real resample: the test only needs other lengths and rates)
    return Reel(r.name, r.mulaw[::rate], rate, shift, [x // rate for x in r.slices])

reels = [film0, None, half(film(1), 2, 4), half(film(2), 3, 2), None, film(4), None, half(film(5), 2, 1)]
for w3 in (False, True):
    bank = build(reels, w3)
    assert len(bank) <= BANK_ROOM(w3) and struct.unpack("<I", bank[8:12])[0] == len(bank)
    got = check(bank, w3)
    assert [g and g.name for g in got] == [r and r.name for r in reels]
    for g, r in zip(got, reels):
        if r is None:
            continue
        assert (g.rate, g.shift, g.slices) == (r.rate, r.shift, r.slices)
        assert g.mulaw == coarse(r), r.name
    runs = RUNS(w3)
    for i, g in enumerate(got):
        if g is None:
            continue
        s = bank[16 + i * 88:16 + (i + 1) * 88]
        n, table = struct.unpack("<II", s[12:20])
        nb = (n + 255) // 256
        where = lambda x: next(j for j, (a, ln, _) in enumerate(runs) if a <= x < a + ln)
        assert where(table) == where(table + 4 * nb - 1)
        for j in range(nb):
            o = struct.unpack("<I", bank[table + 4 * j:table + 4 * j + 4])[0]
            end = tapepack.decode_block(bank, o)[1]
            assert where(o) == where(end + 3), "block %d of slot %d" % (j, i)
    # nothing is laid on the 8 reserved bytes of a W0/W2 sector
    for off, data in to_flash(bank, w3):
        for sec in list(range(0xE5000, 0xFC000, 4096)) + list(range(0x93000, 0x97000, 4096)):
            assert off + len(data) <= sec + 0xF00 or off >= sec + 0xF08, hex(off)
            # (a piece lies wholly in or out of the sector, as the runs do)
    assert sum(len(d) for _, d in to_flash(bank, w3)) == len(bank)
    assert to_flash(bank, w3)[-1][0] == 0x97000        # the header is written last

# a bank breaks one rule at a time (and has a right CRC but for "crc")
bank = build(reels)
ALL = ["magic", "version", "crc", "length", "rate", "slices0", "slices17", "starts", "table", "block", "straddle", "shift",
       "slots", "name", "start0", "tablerun", "low", "step", "alias"]
assert sorted(reelbank.RULES) == sorted(ALL)
WORD = {"magic": "magic", "version": "version", "crc": "crc", "length": "length", "rate": "rate", "slices0": "slices",
        "slices17": "slices", "starts": "starts", "table": "table outside", "block": "outside [", "straddle": "straddle",
        "shift": "shift", "slots": "slots", "name": "name", "start0": "starts", "tablerun": "table across",
        "low": "outside [", "step": "step", "alias": "overlap"}

def sealed(b):                       # a bank with its length and CRC made right for the bytes it has
    b = bytearray(b)
    b[8:12] = struct.pack("<I", len(b)); b[12:16] = struct.pack("<I", zlib.crc32(bytes(b[16:])))
    return bytes(b)

for rule in ALL:
    bad = break_rule(bank, rule)
    assert bad != bank
    must_raise(lambda: check(bad), WORD[rule])
    if rule != "crc":
        assert struct.unpack("<I", bad[12:16])[0] == zlib.crc32(bad[16:struct.unpack("<I", bad[8:12])[0]]), rule

# more ways to be no bank, each with a right CRC
def poke(off, data, cut=None):
    b = bytearray(bank); b[off:off + len(data)] = data
    return sealed(b[:cut] if cut else b)
S0 = 16 + 0 * 88                                           # slot 0: film 0
n0, table0 = struct.unpack("<II", bank[S0 + 12:S0 + 20])
b2 = bytearray(bank); b2[S0 + 11] = 2; b2[S0 + 24:S0 + 28] = struct.pack("<I", n0)
must_raise(lambda: check(sealed(b2)), "starts")                       # a start at the samples' end
for ch in (b"a", b"-", b"\xff"):
    must_raise(lambda: check(poke(S0 + 3, ch)), "name")
check(poke(S0, b"A1 "))                                     # (capitals, digits and spaces are names)
length = len(bank)
must_raise(lambda: check(poke(S0 + 16, struct.pack("<I", length - 2))), "table past the length")
last = max(struct.unpack("<I", bank[table0 + 4 * j:table0 + 4 * j + 4])[0] for j in range((n0 + 255) // 256))
must_raise(lambda: check(sealed(bank[:last + 3])), "past the length")   # a block cut short
b3 = bytearray(build([None, film0])); b3[16 + 3] = 0xff    # (an empty slot's name is not read)
assert check(sealed(b3))[0] is None
check(bank)

# the fixtures dsp/tape.c's test asks for: a film slower, and a bank whose last block ends on a run's last byte
slow = reelbank.film_reel(0, 3, 0)
assert (slow.rate, len(slow.mulaw), slow.slices) == (3, len(film0.mulaw) // 3, [x // 3 for x in film0.slices])
plain = build([slow])
moved = reelbank.at_run_end(plain)
assert len(moved) == RUNS()[0][1] and check(moved)[0].mulaw == check(plain)[0].mulaw
n3, t3 = struct.unpack("<II", moved[16 + 12:16 + 20])
a3 = struct.unpack("<I", moved[t3 + 4 * ((n3 + 255) // 256 - 1):][:4])[0]
assert tapepack.decode_block(moved, a3)[1] + 4 == RUNS()[0][1]
import tempfile
with tempfile.TemporaryDirectory() as d:
    out, mu4 = os.path.join(d, "f.bank"), os.path.join(d, "f.mu")
    import contextlib, io
    with contextlib.redirect_stdout(io.StringIO()):
        reelbank.main(["film", "0", out, "--rate", "2", "--shift", "4", "--expect", mu4])
    got = check(open(out, "rb").read())[0]
    assert (got.rate, got.shift) == (2, 4) and open(mu4, "rb").read() == got.mulaw == coarse(reelbank.film_reel(0, 2, 4))

# the check's work is bounded by the bank's size: a crafted bank refused before a block is decoded, the most a bank the
# rules take can ask of it, and an honest bank with as many blocks as fit (counted in blocks decoded, not in time)
decoded = [0]
plain_decode = tapepack.decode_block
def counted(buf, at):
    decoded[0] += 1
    return plain_decode(buf, at)
def work(bank):
    decoded[0] = 0
    tapepack.decode_block = counted
    try:
        return check(bank), decoded[0]
    finally:
        tapepack.decode_block = plain_decode
hostile = reelbank.crafted("hostile")
assert len(hostile) == 45053
try:
    work(hostile)
except ValueError as e:
    assert "overlap" in str(e), str(e)
    assert decoded[0] == 0, decoded[0]
else:
    raise AssertionError("the hostile bank was taken")
crowd, n_crowd = work(reelbank.crafted("crowded"))
assert all(r and (r.rate, r.shift) == (3, 4) for r in crowd) and n_crowd > 1200, n_crowd
alike, n_alike = work(reelbank.crafted("alike"))
assert alike[0].name == "ALIKE" and n_alike <= 4 * n_crowd, (n_alike, n_crowd)
assert n_alike == (BANK_ROOM() - reelbank.FIRST) // 41                       # (a block of 33 bytes, its four, its entry)

# too much: 20 s of film at rate 1 and 8 bits does not fit
big = Reel("BIG", (film0.mulaw + film(1).mulaw + film(2).mulaw + film(3).mulaw)[:int(20 * reelbank.RATE)], 1, 0, [0])
must_raise(lambda: build([big]), "too big by")

# the fixtures the JavaScript is tested against (they need numpy): the banks are the reference's own, and the cuts are
# what the silence rule says of the sound they sit beside
try:
    import numpy as np
except ImportError:
    if os.environ.get("BLOOM_STRICT") == "1":
        raise SystemExit("FAIL reelbank_test: the fixtures not tested (no numpy; BLOOM_STRICT=1)")
    print("reelbank_test: fixtures skipped (no numpy)")
else:
    import json
    with tempfile.TemporaryDirectory() as d:
        reelbank.main(["fixtures", d])
        from_hex = lambda r: r and Reel(r["name"], bytes.fromhex(r["mulaw"]), r["rate"], r["shift"], r["slices"])
        js = json.load(open(os.path.join(d, "banks.json")))
        assert len(js["banks"]) >= 3 and len({(r["rate"], r["shift"]) for b in js["banks"] for r in b["reels"] if r}) >= 6
        for b in js["banks"]:
            rs = [from_hex(r) for r in b["reels"]]
            assert open(os.path.join(d, b["file"]), "rb").read() == build(rs, b["w3"]), b["file"]
            check(open(os.path.join(d, b["file"]), "rb").read(), b["w3"])
        must_raise(lambda: build([from_hex(r) for r in js["toobig"]["reels"]]), "too big by %d bytes" % js["toobig"]["by"])
        films = json.load(open(os.path.join(d, "films.json")))
        assert [bytes.fromhex(f["mulaw"]) for f in films] == [film(n).mulaw for n in range(len(films))]
        cuts = json.load(open(os.path.join(d, "slices.json")))
        assert len(cuts) >= 6 and any(len(c["cuts"]) == c["most"] for c in cuts) and any(len(c["cuts"]) > 2 for c in cuts)
        for c in cuts:
            x = np.fromfile(os.path.join(d, c["file"]), dtype=np.float32).astype(np.float64)
            assert reelbank._auto_slices(x, c["rate"], c["most"]) == c["cuts"], c["file"]
        x = np.fromfile(os.path.join(d, "ulaw_in.f32"), dtype=np.float32).astype(np.float64)
        out = open(os.path.join(d, "ulaw_out.bin"), "rb").read()
        assert len(x) == len(out) == 10000 and out == bytes(reelbank._ulaw(x))
        assert abs(x).max() > 1 and len(set(out)) > 100          # (past full scale, and most of the 255 codes)
print("reelbank_test: ok")
