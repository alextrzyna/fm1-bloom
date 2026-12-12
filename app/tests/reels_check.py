#!/usr/bin/env python3
"""The reel bank over USB (app.h APP_FILES, the platform's companion files: base/docs/COMPANION.md), from the computer's
side. One file, "reels", index 0.
  reels_check.py banks DIR                  the banks the tests send: reels2.bank (film 0 itself, film 1 slower and
                                            coarser), broken.bank (reels2 breaking the "step" rule), junk.bin
  reels_check.py --frames IN.txt OUT.txt DIR   a simulator script with its "@" lines made into the companion's frames
                                            and the answers they must get (expect_sysex):
      @ls SIZE                 the file listed: kind bank, read write delete, SIZE bytes, REEL_ROOM of room
      @put FILE [cut N] [busy] [refused]   begin, the data in 512-byte frames, commit; cut N: no more after the Nth
                               data frame; busy: the begin refused as busy; refused: the commit refused (the flash's 6)
      @resume FILE N           a begin of the write cut after N frames, after the load lapsed: the platform resumes it
                               (it answers where it stopped), the app has dropped it (the next frame refused: 6)
      @delete                  the file deleted
  reels_check.py free FLASH...              the windows (docs/REELS-FORMAT.md, W3 too) erased in these 1 MiB images
  reels_check.py check DIR                  after tests/reels_load.txt: REEL 6 sounds as film 0, a deleted bank's step is
                                            silent, project 1 and the sound bank are byte for byte as before
  reels_check.py serve DIR                  through base/tools/fm1_companion.py's client against bloom_host --serve: ls,
                                            put, ls, get (the same bytes), rm, ls"""
import os, re, struct, sys, wave, zlib

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(HERE, "tools"))
sys.path.insert(0, os.path.join(HERE, "..", "base", "tools"))
import reelbank
import fm1_companion as fc

FILES, NAME, KIND_BANK, FLAGS = 0x61, b"reels", 4, 1 | 2 | 4
ROOM = reelbank.BANK_ROOM()
CHUNK = 512
WINDOWS = [(0x97000, 0xA2000), (0xDE000, 0xE0000), (0xE5000, 0xFC000), (0x93000, 0x97000)]   # W1, W3, W2, W0
bad = 0

def check(good, what):
    global bad
    print(("ok   " if good else "FAIL ") + what)
    bad += not good

def frame(body):
    return fc.INST.frame(FILES, bytes(body)).hex().upper()

def op(o, *rest):
    return struct.pack("<BH", o, 0) + b"".join(rest)

def answer(o, st, *rest):                     # op, status, u16 index, the rest
    return struct.pack("<BBH", o, st, 0) + b"".join(rest)

def banks(d):
    os.makedirs(d, exist_ok=True)
    two = reelbank.build([reelbank.film(0), reelbank.film_reel(1, 3, 4)])
    open(os.path.join(d, "reels2.bank"), "wb").write(two)
    open(os.path.join(d, "broken.bank"), "wb").write(reelbank.break_rule(two, "step"))
    open(os.path.join(d, "junk.bin"), "wb").write(bytes((i * 37 + 11) & 255 for i in range(3000)))
    open(os.path.join(d, "full.bank"), "wb").write(full_bank())

def full_bank():                              # the films, each as large as still fits, until the room is all but full:
    reels = []                                # every window written to its last run (W2's ends at 0xFC000, W0's at 0x97000)
    for n in range(6):
        for rate, shift in ((1, 0), (1, 2), (2, 0), (2, 4), (3, 4)):
            try:
                bank = reelbank.build(reels + [reelbank.film_reel(n, rate, shift)])
            except ValueError:
                continue
            reels.append(reelbank.film_reel(n, rate, shift))
            break
    bank = reelbank.build(reels)
    last = max(a + n for a, n, _ in reelbank.RUNS() if a < len(bank))
    assert len(bank) > ROOM - 64 and last == ROOM, (len(bank), ROOM)
    return bank

def frames(src, dst, d):
    out = []
    def req(body, ans):
        out.append("sysex " + frame(body))
        out.append("wait 2")
        out.append("expect_sysex " + frame(ans))
    for line in open(src):
        w = line.split()
        if not w or not w[0].startswith("@"):
            out.append(line.rstrip("\n"))
            continue
        out.append("# " + line.strip())
        if w[0] == "@ls":
            req(op(fc.OP_LIST), answer(fc.OP_LIST, 0, struct.pack("<HBBII", 1, KIND_BANK, FLAGS, int(w[1]), ROOM), NAME + b"\0"))
        elif w[0] == "@resume":
            data = open(os.path.join(d, w[1]), "rb").read()
            at = int(w[2]) * CHUNK
            req(op(fc.OP_BEGIN, struct.pack("<II", len(data), zlib.crc32(data))), answer(fc.OP_BEGIN, 0, struct.pack("<I", at)))
            req(op(fc.OP_DATA, struct.pack("<I", at), data[at:at + CHUNK]), answer(fc.OP_DATA, 6, struct.pack("<I", 0)))
            out.append("sysex_out")
        elif w[0] == "@delete":
            req(op(fc.OP_DELETE), answer(fc.OP_DELETE, 0))
        elif w[0] == "@put":
            data = open(os.path.join(d, w[1]), "rb").read()
            crc = zlib.crc32(data)
            cut = int(w[w.index("cut") + 1]) if "cut" in w else None
            if "busy" in w:
                req(op(fc.OP_BEGIN, struct.pack("<II", len(data), crc)), answer(fc.OP_BEGIN, 1))
                continue
            req(op(fc.OP_BEGIN, struct.pack("<II", len(data), crc)), answer(fc.OP_BEGIN, 0, struct.pack("<I", 0)))
            for k, at in enumerate(range(0, len(data), CHUNK)):
                if cut is not None and k == cut:
                    break
                nxt = min(at + CHUNK, len(data))
                req(op(fc.OP_DATA, struct.pack("<I", at), data[at:nxt]), answer(fc.OP_DATA, 0, struct.pack("<I", nxt)))
            else:
                req(op(fc.OP_COMMIT), answer(fc.OP_COMMIT, 6 if "refused" in w else 0, struct.pack("<II", len(data), crc)))
            out.append("sysex_out")                # (forgotten: the same answers again next time are new)
        else:
            raise SystemExit("%s: %s: not a reels line" % (src, line.strip()))
    open(dst, "w").write("\n".join(out) + "\n")

def free(paths):
    for p in paths:
        img = open(p, "rb").read()
        for lo, hi in WINDOWS:
            used = sum(b != 0xFF for b in img[lo:hi])
            check(used == 0, "%s: 0x%05X..0x%05X erased (%d bytes not)" % (os.path.basename(p), lo, hi - 1, used))

def load(path):
    w = wave.open(path)
    ch = w.getnchannels()
    v = struct.unpack("<%dh" % (w.getnframes() * ch), w.readframes(w.getnframes()))
    return v

def store_pairs():                            # APP_STORE_MAP from app.h: each object's A / B pair
    text = open(os.path.join(HERE, "app.h")).read()
    m = re.search(r"#define APP_STORE_MAP \{(.*?)\}", text, re.S)
    return [int(x, 16) for x in re.findall(r"0x([0-9A-Fa-f]+)u", m.group(1))]

def after(d):
    a, b = load(os.path.join(d, "film0.wav")), load(os.path.join(d, "reel6.wav"))
    pk = max(abs(x) for x in a) / 32768
    diff = max(abs(x - y) for x, y in zip(a, b)) / 32768 if len(a) == len(b) else 1.0
    check(pk > 0.02 and len(a) == len(b) and diff == 0, "REEL 6 (slot 0: film 0 itself) sounds as film 0, sample for "
          "sample (peak %.3f, the most they differ %.6f)" % (pk, diff))
    s = load(os.path.join(d, "reel_step.wav"))
    pk_s = max(abs(x) for x in s) / 32768
    check(pk_s > 0.02, "project 2's tape step on REEL 6 sounds while the bank is there (peak %.3f)" % pk_s)
    g = load(os.path.join(d, "deleted.wav"))
    pk_g = max(abs(x) for x in g) / 32768
    check(pk_g < 1e-4, "the same step, the bank deleted: silent (peak %.6f, under -80 dB)" % pk_g)
    x, y = open(os.path.join(d, "before.flash"), "rb").read(), open(os.path.join(d, "after.flash"), "rb").read()
    pairs = store_pairs()
    # the script itself saves these between the two dumps, as any use would: which project is open (OBJ_SET, 7: it
    # opens project 2, then 1) and project 2, whose tape track gets a sound and a step (its settings and patterns A-D,
    # 8..12; E and F, OBJ_EXT + 2 and + 3, 25 and 26). Everything else outside the windows must not change
    saved = [pairs[i] for i in (7, 8, 9, 10, 11, 12, 25, 26)]
    used = [w for w in WINDOWS if w[0] != 0xDE000]   # (W3 is not the bank's: REEL_W3 0, so it counts as outside)
    def ours(a):
        return any(lo <= a < hi for lo, hi in used) or any(p <= a < p + 0x2000 for p in saved)
    diff = [a for a in range(0, len(x), 0x1000) if not ours(a) and x[a:a + 0x1000] != y[a:a + 0x1000]]
    check(len(x) == len(y) == 1 << 20 and not diff, "after every load, cut, refusal and delete, the whole flash outside "
          "the windows as before, but the sectors the script saved (%d differ%s)" % (len(diff), (": " + " ".join(
              "0x%05X" % a for a in diff[:8])) if diff else ""))
    check(any(b != 0xFF for b in x[pairs[3]:pairs[3] + 0x2000]) and any(b != 0xFF for b in x[pairs[0]:pairs[0] + 0x2000]),
          "(project 1's pattern A and the sound bank were saved before: there was something to keep)")

def serve(d):
    sim = "build/host/bloom_host --serve " + d
    c = fc.Client(fc.ServeLink(sim))
    data = open(os.path.join(d, "reels2.bank"), "rb").read()
    def ls():
        return [f for f in c.files() if f["name"] == "reels"]
    f = ls()
    check(len(f) == 1 and f[0]["index"] == 0 and f[0]["kind"] == "bank" and f[0]["flags"] == FLAGS and f[0]["size"] == 0
          and f[0]["room"] == ROOM, "ls: reels, a bank, read write delete, size 0, room %d (%s)" % (ROOM, f))
    c.write(0, data)
    f = ls()
    check(f and f[0]["size"] == len(data), "put a two-reel bank: ls says %s bytes (%d sent)" % (f and f[0]["size"], len(data)))
    got = c.read(0)
    check(got == data, "get: the same %d bytes back" % len(got))
    c.delete(0)
    f = ls()
    check(f and f[0]["size"] == 0, "rm: size 0 again")
    full = open(os.path.join(d, "full.bank"), "rb").read()
    c.write(0, full)
    got = c.read(0)
    check(got == full, "a bank all but filling the room (%d of %d bytes): put, and the same back" % (len(full), ROOM))
    c.link.p.stdin.write("quit\n")
    c.link.p.stdin.close()
    c.link.p.wait()

def main(a):
    if a[0] == "banks":
        banks(a[1])
    elif a[0] == "--frames":
        frames(a[1], a[2], a[3])
    elif a[0] == "free":
        free(a[1:])
    elif a[0] == "check":
        after(a[1])
    elif a[0] == "serve":
        serve(a[1])
    else:
        sys.exit(__doc__)
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main(sys.argv[1:])
