# The reel bank

A bank is up to eight of the person's own reels, laid in the FM-1's spare flash by the Reels page and read by TAPE
beside the six films. Three programs handle it and must agree byte for byte: the reference, `tools/reelbank.py`
(with `tools/tapepack.py`'s blocks); the reader in `dsp/`; and the page's JavaScript writer. The reference's test
is `tests/reelbank_test.py`. All numbers are little-endian.

## Windows and the logical address

The bank is one run of *logical* bytes laid over these windows of flash, in this order, skipping bytes
`0xF00..0xF07` of every 4 KiB sector in W2 and W0:

| Order | Window | Flash | Logical bytes |
|---|---|---|---|
| 1 | W1 | `0x97000..0xA1FFF` | 45,056 |
| 2 | W3 (only if the device is found to leave it free) | `0xDE000..0xDFFFF` | 8,192 |
| 3 | W2 | `0xE5000..0xFBFFF` | 23 x 4,088 = 94,024 |
| 4 | W0 | `0x93000..0x96FFF` | 4 x 4,088 = 16,352 |

Why these, and why this order:

- W1 is the data area below BLOOM's store objects (which start at `0xA2000`), and the platform's update rule about
  the eight bytes does not reach it, so it has no holes. It comes first so the header, at its start, and the bulk
  of the bank sit in the window that is one long run.
- W3 is free as far as the map shows (the highest store pair ends at `0xDDFFF`, the data area at `0xE0000`) but
  nothing names it, so it joins only when a dump of a used device confirms it. Without it every number below is
  the W3-less one.
- W2 and W0 are the platform's extra data windows; the update loader keeps `0xF00..0xF07` of each of their
  sectors erased, so the bank skips those bytes. An update stages in `0xE0000..0xE4FFF` and erases only that, so a
  bank survives an update.
- W0 is last because it is the smallest and the most broken up.

A *run* is a stretch of logical bytes that is contiguous in flash: a window without holes is one run; in W2 and W0
the first run is 3,840 bytes, each one between two holes 4,088, the last 248. The bank has 30 runs without W3
(31 with). `BANK_ROOM` is their sum: 155,432 bytes (163,624 with W3).

Why runs matter: the device reads a block in place, as one run of bytes, so a block (and the four bytes after it,
which the unpacker reads ahead) never crosses a run's end. The writer pads to the next run instead.

## Header

Logical bytes 0..719, physically the first bytes of W1, **written last**.

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | magic `"BLRB"` |
| 4 | 1 | version, 1 |
| 5 | 1 | slots, 8 |
| 6 | 2 | 0 |
| 8 | 4 | length: the bank's logical bytes, header included |
| 12 | 4 | CRC-32 (zlib's) of logical bytes 16..length-1 |
| 16 | 8 x 88 | the slots |

## Slot (88 bytes)

| Offset | Size | Field |
|---|---|---|
| 0 | 10 | name: capitals, digits, space; space padded |
| 10 | 1 | rate: 0 is an empty slot; 1, 2, 3 the divisor (14.7, 7.4, 4.9 kHz) |
| 11 | 1 | slices, 1..16 |
| 12 | 4 | samples |
| 16 | 4 | table: the logical offset of the reel's block table |
| 20 | 16 x 4 | slice starts, in the reel's own samples; unused ones 0; the first is 0; rising |
| 84 | 4 | 0 |

An empty slot is read no further than its rate byte (the writer leaves it all zero).

## Block table

One u32 per block of 256 samples (`ceil(samples / 256)`): the block's logical offset. Tables and blocks may sit
anywhere after the header, in any order. A table lies inside one run. Tables and blocks do not overlap or repeat:
no two entries point at one block and no two slots share a table, so the sum of their sizes (each table's bytes, each
block's bytes and its four) is at most `length - 720`.

## Block

As `tools/tapepack.py`'s (a Rice-coded, predicted block of 256 samples, standing alone), except that the first
byte is `(shift << 5) | (predictor << 3) | k`, shift 0..4. With shift `s`, the block's samples are the steps
`o >> s` (o: the mu-law step 0..255 in order of loudness, 0 the loudest negative, 255 the loudest positive). A
decoded step `v` stands for `min(255, (v << s) + ((1 << s) >> 1))` (the middle of its cell; for `s = 0`, itself).
The predictor's guess is made from the two stand-ins before as in the films, taken as a step, and shifted the
same way (`>> s`) before the residual is added. Shift 0 is today's block exactly: `pack(data)` still makes the
films' bytes. A reel's last block is padded to 256 samples by repeating its last step.

The packer is the one in `tapepack.pack_block`: the predictor is tried from 0 to 3, then k from 0 to 7, and the
first of the smallest (fewest bits) wins, so every writer makes the same bytes. The shift is per block: a reel's blocks may differ, though `reelbank.py` writes one shift a reel. Each block is
followed by four reserved bytes, zero, which belong to it: the next item starts after them, and `length` includes
the last block's four.

## Layout

The reference writes the header's room (0..719) first, then the **tables** of the reels in slot order, then the
**blocks** of the reels in slot order, each in its place at the next free byte; an item (a table, or a block plus
four) that would cross a run's end starts the next run instead. The padding is zero. The bank's length is where
the last item ends. If that is past `BANK_ROOM`, `build` raises "too big by N bytes".

## Sound, and what is no bank

A bank whose magic, version, slots (8), length (at least 720, at most `BANK_ROOM`) or CRC fails is no bank. So is a
bank with a slot (one whose rate is not 0) that has any of: a rate over 3; a name byte that is not a capital A-Z, a
digit 0-9 or a space (an empty slot's name is not read); slices 0 or over 16; starts not rising, the first not 0, or
one at or past the samples; a table or a block whose first byte is outside `[720, length)`; any byte of a table, or of
a block together with the four bytes after it, at or past `length`; a table, or a block with its four bytes, across
a run's end; a block whose shift is over 4; a block that decodes to a step outside `0..(255 >> shift)`; or tables
and blocks whose sizes add up to more than `length - 720` (they overlap or repeat). That last rule bounds a checker's
work by the bank's size: without it a 45 KB bank of eight slots on one table, every entry the same block, asks for
86,544 blocks to be decoded, and the device checks at every start under an 8 s watchdog. The cheap rules come first:
the header, the CRC, then every slot and its table (and the tables' sizes) before any block is decoded.
`reelbank.check` raises `ValueError` naming the rule; the device
checks the same before it uses a bank, whoever wrote it. `reelbank.py break IN.bank OUT.bank RULE` makes a bank
that breaks one rule and has a right CRC (RULE: magic, version, crc, length, rate, slices0, slices17, starts,
table, block, straddle, shift, slots, name, start0, tablerun, low, step, alias; `crc` has a wrong CRC and nothing else wrong, `length` is padded to a length one
over the room, `alias` copies the first reel's slot into an empty one), for the checkers' tests. `reelbank.py crafted
KIND OUT.bank` makes the banks the checkers' work is counted on (hostile, alike, crowded: see `crafted`).

A bank that passes every rule but holds no reel (every slot empty) is taken by `reelbank.check` and the page's
checker as eight empty slots; the device counts it as no bank (`tape_bank_set` answers 0 reels, and a load that
ends with one is refused). The page never sends one.

## Flash

`reelbank.to_flash(bank)` gives `(flash offset, bytes)` pieces: the bytes after the header first, the header
(`0x97000`) last, so an interrupted load leaves no bank. Nothing falls on a hole.

## Lo-fi as a choice: what fits

Measured with `reelbank.py table` (it runs `build` on the films' own decoded audio, 2026-12-11; the films joined
and, where they run out, joined again, cut into 8 reels; for the slower rates the audio is decimated by the mean
of 2 or 3 samples, a plain low-pass, not `reels.py`'s ffmpeg resample, so a real recording may differ a little;
the run takes about 100 s). Seconds that fit in 155,432 B (no W3), header and tables included:

| | 8-bit (shift 0) | 6-bit (2) | 5-bit (3) | 4-bit (4) |
|---|---|---|---|---|
| film rate | 13.2 | 18.3 | 22.3 | 28.7 |
| half rate | 22.3 | 31.6 | 38.4 | 47.1 |
| third rate | 32.6 | 44.0 | 53.6 | 66.2 |

The design's estimate (152 KiB, from a script that ignored the tables and padding) was 14 / 20 / 25 / 31, 24 / 34 /
41 / 51 and 35 / 47 / 57 / 71. Every measured cell is 6 to 11 % below it (the worst, film rate 5-bit, 11 %), so
none is over 15 % off. The room is a little smaller (155,432 against 155,648), and the tables and the padding at
run ends cost the rest. The page's meter uses the true packed size of the person's own sound, never this table.
