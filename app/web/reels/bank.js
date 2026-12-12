// SPDX-License-Identifier: MPL-2.0
// The reel bank, written by the Reels page: this is tools/reelbank.py and tools/tapepack.py in JavaScript, and makes
// the same bytes (tests/bank_js_test.mjs checks it against them; docs/REELS-FORMAT.md is the format). Plain ES module,
// no dependencies, nothing that only node has, so the page and the tests load the same file.
//
// A reel is {name, mulaw, rate, shift, slices}: mulaw a Uint8Array of the samples as tools/reels.py makes them,
// rate the divisor 1..3, shift 0..4 (the steps stored are the mu-law steps >> shift), slices the starts in samples.
//
// Counting: JavaScript's bit operators are 32-bit and signed. Every number here that goes through one is small (a
// sample, a guess, a bit buffer of 31 bits at most); the bank's offsets, its length and its CRC are only added,
// compared and written with DataView, and the CRC is made unsigned (>>> 0) before it is stored or compared.

export const BLOCK = 256;
const HEAD = 16, SLOTS = 8, SLOT = 88;
const FIRST = HEAD + SLOTS * SLOT;               // 720: the first byte after the header
const HOLE_FROM = 0xF00, HOLE_TO = 0xF08;        // bytes of every sector of W2 and W0 that are not ours
const MAGIC = [0x42, 0x4C, 0x52, 0x42];          // "BLRB"
const VERSION = 1;

// ---- mu-law steps ------------------------------------------------------------------------------------------------

// a step's plain number, a mu-law byte's step (0 the loudest negative .. 255 the loudest positive), and back
function linOf(o) {
  const m = o >= 128 ? o - 128 : 127 - o;
  const v = ((((m & 15) << 3) + 0x84) << (m >> 4)) - 0x84;
  return o >= 128 ? v : -v;
}
function ordOf(v) {                              // the step a plain number falls on
  const m = Math.min(Math.abs(v), 32124) + 0x84;
  const e = (32 - Math.clz32(m)) - 8;
  const i = (e << 4) | ((m >> (e + 3)) & 15);
  return v >= 0 ? 128 + i : 127 - i;
}
function order(b) {
  const u = ~b & 255;
  return !(u & 128) ? 128 + (u & 127) : 127 - (u & 127);
}
function byteOf(o) {
  const u = o >= 128 ? o - 128 : 0x80 | (127 - o);
  return ~u & 255;
}
function stood(v, s) {                           // the step a coarse step v stands for (s: the shift)
  return Math.min(255, (v << s) + ((1 << s) >> 1));
}
const LIN = Int32Array.from({ length: 256 }, (_, o) => linOf(o));
const ORDER = Uint8Array.from({ length: 256 }, (_, b) => order(b));
const BYTE = Uint8Array.from({ length: 256 }, (_, o) => byteOf(o));

function guess(p, x1, x2) {
  return p === 0 ? x1 : p === 1 ? 2 * x1 - x2 : p === 2 ? (15 * x1 - 7 * x2) >> 3 : 0;
}

// ---- one block ---------------------------------------------------------------------------------------------------

const Z = [0, 1, 2, 3].map(() => new Int32Array(BLOCK));      // the residuals of each predictor, for the block in hand
const OUT = new Uint8Array(1 + ((33 * BLOCK + 7) >> 3));      // the longest a block can be

// 256 steps (0..255, in order of loudness) -> the block's bytes. The first byte is (shift << 5) | (predictor << 3) | k;
// predictor and k are the first of the smallest (p from 0, then k from 0), as in tapepack.pack_block.
export function packBlock(steps, shift = 0) {
  if (steps.length !== BLOCK || !(shift >= 0 && shift <= 4 && shift === (shift | 0))) throw new Error("packBlock: 256 steps, shift 0..4");
  const o = new Int32Array(BLOCK);
  for (let i = 0; i < BLOCK; i++) o[i] = steps[i] >> shift;
  let bestBits = Infinity, bestP = 0, bestK = 0;
  for (let p = 0; p < 4; p++) {
    const z = Z[p];
    let x1 = 0, x2 = 0;
    for (let i = 0; i < BLOCK; i++) {
      const v = o[i];
      const r = v - (ordOf(guess(p, x1, x2)) >> shift);
      z[i] = r >= 0 ? 2 * r : -2 * r - 1;
      x2 = x1; x1 = LIN[stood(v, shift)];
    }
    for (let k = 0; k < 8; k++) {
      let n = 0;
      for (let i = 0; i < BLOCK; i++) { const q = z[i] >> k; n += q < 24 ? q + 1 + k : 33; }
      if (n < bestBits) { bestBits = n; bestP = p; bestK = k; }
    }
  }
  const z = Z[bestP], k = bestK;
  let len = 0, acc = 0, nb = 0;                  // acc holds nb (under 8) bits, then at most 24 more: under 2^31
  OUT[len++] = (shift << 5) | (bestP << 3) | k;
  const put = (value, n) => {
    acc = (acc << n) | value; nb += n;
    while (nb >= 8) { nb -= 8; OUT[len++] = (acc >> nb) & 255; acc &= (1 << nb) - 1; }
  };
  for (let i = 0; i < BLOCK; i++) {
    const v = z[i], q = v >> k;
    if (q < 24) { put(((1 << q) - 1) << 1, q + 1); put(v & ((1 << k) - 1), k); }
    else { put(0xFFFFFF, 24); put(v, 9); }
  }
  if (nb) OUT[len++] = (acc << (8 - nb)) & 255;
  return OUT.slice(0, len);
}

// the block at buf[at] -> {mulaw: its 256 mu-law bytes, end: where its bytes end}; throws if the shift is over 4, a
// step falls outside 0..(255 >> shift), or buf ends first
export function unpackBlock(buf, at) {
  const s = buf[at] >> 5, p = (buf[at] >> 3) & 3, k = buf[at] & 7;
  if (s > 4) throw new Error("shift " + s);
  let bp = (at + 1) * 8, x1 = 0, x2 = 0;
  const res = new Uint8Array(BLOCK);
  const take = (c) => {
    let v = 0;
    for (let i = 0; i < c; i++) {
      if ((bp >> 3) >= buf.length) throw new Error("block runs past the end");
      v = (v << 1) | ((buf[bp >> 3] >> (7 - (bp & 7))) & 1); bp++;
    }
    return v;
  };
  for (let i = 0; i < BLOCK; i++) {
    let q = 0;
    while (q < 24 && take(1)) q++;
    const z = q === 24 ? take(9) : (q << k) | take(k);
    const r = !(z & 1) ? z >> 1 : -((z + 1) >> 1);
    const v = (ordOf(guess(p, x1, x2)) >> s) + r;
    if (!(v >= 0 && v <= (255 >> s))) throw new Error("step " + v + " out of range");
    const st = stood(v, s);
    res[i] = BYTE[st]; x2 = x1; x1 = LIN[st];
  }
  return { mulaw: res, end: (bp + 7) >> 3 };
}

// ---- mu-law and the silence rule ---------------------------------------------------------------------------------

function roundHalfEven(t) {                      // numpy's round
  const f = Math.floor(t), d = t - f;
  return d < 0.5 ? f : d > 0.5 ? f + 1 : (f % 2 === 0 ? f : f + 1);
}

// G.711, as tools/reels.py's ulaw: samples in +-1 -> bytes
export function mulaw(x) {
  const out = new Uint8Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const t = roundHalfEven(Math.abs(x[i]) * 32124);
    const v = (t >= 32124 ? 32124 : t > 0 ? t : 0) + 0x84;
    const e = (31 - Math.clz32(v)) - 7;
    const m = (v >> (e + 3)) & 15;
    out[i] = ~((x[i] < 0 ? 0x80 : 0) | (e << 4) | m) & 0xFF;
  }
  return out;
}

// and back: mu-law bytes -> samples in +-1 (each step's own value, as TAPE plays it, over the same 32,124)
export function linear(mu) {
  return Float32Array.from(mu, (b) => LIN[ORDER[b]] / 32124);
}

// where the sound starts again after a pause (tools/reelbank.py's _auto_slices): the starts in samples, the first 0,
// the closest two joined while there are more than `most`
export function autoSlices(x, rate, most = 16) {
  const n = x.length, w = Math.max(1, Math.trunc(rate * 0.01));
  const sq = new Float64Array(n);
  for (let i = 0; i < n; i++) sq[i] = x[i] * x[i];
  const c = 1 / w, lead = (w - 1) >> 1;          // numpy's "same": the middle n of the full convolution, from lead on
  const env = new Float64Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) {
    const m = i + lead;                          // full[m] is the sum of sq[j] * c for j from m - w + 1 to m
    let sum = 0;
    for (let j = Math.max(0, m - w + 1); j <= Math.min(n - 1, m); j++) sum += sq[j] * c;
    env[i] = Math.sqrt(sum);
    if (env[i] > top) top = env[i];
  }
  const limit = Math.max(top * 0.045, 1e-4), gap = Math.trunc(rate * 0.11), back = Math.trunc(rate * 0.012);
  const cuts = [0];
  let i = 0;
  while (i < n) {
    if (env[i] < limit) {
      let j = i;
      while (j < n && env[j] < limit) j++;
      if (j - i >= gap && j < n && i > 0) cuts.push(Math.max(0, j - back));
      i = j;
    } else i++;
  }
  while (cuts.length > most) {
    let at = 0;
    for (let d = 1; d + 1 < cuts.length; d++) if (cuts[d + 1] - cuts[d] < cuts[at + 1] - cuts[at]) at = d;
    cuts.splice(at + 1, 1);
  }
  return cuts;
}

// The same rule for a sound with noise under it (an old film's hiss, hum and crackle), which the rule above hears as
// never pausing. The level a pause must fall under is the plain rule's (a part of the loudest) or, when the noise is
// above that, two and a half times the noise floor (8 dB over it), and never more than half the loudest. The floor is
// the level the quietest sixth of the sound stays under. A click shorter than 25 ms does not end a pause. On a clean
// sound the cuts are the plain rule's. Returns the cuts and what it heard: { cuts, top, floor, limit } (levels 0..1).
export function pauseSlices(x, rate, most = 16) {
  const n = x.length, w = Math.max(1, Math.trunc(rate * 0.01)), lead = (w - 1) >> 1;
  const env = new Float64Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) {                  // (the plain rule's 10 ms window)
    const m = i + lead, lo = Math.max(0, m - w + 1), hi = Math.min(n - 1, m);
    let sum = 0;
    for (let j = lo; j <= hi; j++) sum += x[j] * x[j] / w;
    env[i] = Math.sqrt(sum);
    if (env[i] > top) top = env[i];
  }
  const some = [];
  for (let i = w; i + w < n; i += Math.max(1, w >> 1)) some.push(env[i]);     // (not the ends: the window runs off them)
  some.sort((p, q) => p - q);
  const floor = some.length ? some[Math.trunc(some.length * 0.15)] : 0;
  const limit = Math.max(top * 0.045, Math.min(floor * 2.5, top * 0.5), 1e-4);
  const gap = Math.trunc(rate * 0.11), back = Math.trunc(rate * 0.012), click = Math.trunc(rate * 0.025);
  const cuts = [0];
  let i = 0;
  while (i < n) {
    if (env[i] < limit) {
      let j = i;
      for (;;) {
        while (j < n && env[j] < limit) j++;
        let k = j;                               // a short rise with the pause going on after it: a click, not the sound
        while (k < n && k - j < click && env[k] >= limit) k++;
        if (k >= n || k === j || env[k] >= limit) break;
        j = k;
      }
      if (j - i >= gap && j < n && i > 0) cuts.push(Math.max(0, j - back));
      i = j;
    } else i++;
  }
  while (cuts.length > most) {
    let at = 0;
    for (let d = 1; d + 1 < cuts.length; d++) if (cuts[d + 1] - cuts[d] < cuts[at + 1] - cuts[at]) at = d;
    cuts.splice(at + 1, 1);
  }
  return { cuts, top, floor, limit };
}

// ---- CRC-32 (zlib's) ---------------------------------------------------------------------------------------------

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
  return c;
});
function crc32(buf, from, to) {
  let c = 0xFFFFFFFF;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// ---- the windows of flash ----------------------------------------------------------------------------------------

// [{at, n, flash}] of every stretch of the bank's logical bytes that is one piece of flash, in the order the bank fills them
export function runs(w3 = false) {
  const out = [];
  let at = 0;
  const add = (n, flash) => { out.push({ at, n, flash }); at += n; };
  add(11 * 4096, 0x97000);                                                        // W1
  if (w3) add(2 * 4096, 0xDE000);                                                 // W3
  for (const [base, sectors] of [[0xE5000, 23], [0x93000, 4]]) {                  // W2, then W0: a hole in every sector
    add(HOLE_FROM, base);
    for (let i = 1; i < sectors; i++) add(4096 - HOLE_TO + HOLE_FROM, base + i * 4096 - 4096 + HOLE_TO);
    add(4096 - HOLE_TO, base + (sectors - 1) * 4096 + HOLE_TO);
  }
  return out;
}
export function bankRoom(w3 = false) {
  return runs(w3).reduce((a, r) => a + r.n, 0);
}

// ---- building ----------------------------------------------------------------------------------------------------

class TooBig extends Error {
  constructor(by) { super("too big by " + by + " bytes"); this.tooBigBy = by; }
}

function valid(r) {
  if (!/^[A-Z0-9 ]{0,10}$/.test(r.name)) throw new Error("name " + JSON.stringify(r.name));
  if (![1, 2, 3].includes(r.rate)) throw new Error("rate " + r.rate);
  if (!(r.shift >= 0 && r.shift <= 4 && r.shift === (r.shift | 0))) throw new Error("shift " + r.shift);
  if (!r.mulaw.length) throw new Error("a reel with no samples");
  const s = r.slices;
  let ok = s.length >= 1 && s.length <= 16 && s[0] === 0 && s[s.length - 1] < r.mulaw.length;
  for (let i = 1; ok && i < s.length; i++) ok = s[i] > s[i - 1];
  if (!ok) throw new Error("slices " + JSON.stringify(s));
}

function blocksOf(r) {                           // a reel's blocks; the last is padded to 256 samples by repeating its last step
  const out = [], o = new Uint8Array(BLOCK);
  for (let b = 0; b < r.mulaw.length; b += BLOCK) {
    const n = Math.min(BLOCK, r.mulaw.length - b);
    for (let i = 0; i < BLOCK; i++) o[i] = ORDER[r.mulaw[b + (i < n ? i : n - 1)]];
    out.push(packBlock(o, r.shift));
  }
  return out;
}

// what reel takes of the bank's room: its table and its blocks with their four bytes each (not the padding at run ends)
export function reelSize(reel) {
  valid(reel);
  return blocksOf(reel).reduce((a, b) => a + b.length + 4, 4 * Math.ceil(reel.mulaw.length / BLOCK));
}

// up to eight reels (null: an empty slot) -> the bank's logical bytes; throws an Error with `tooBigBy` if they do not fit.
// Tables first, then the blocks; an item that would cross the end of a run starts the next run.
export function buildBank(reels, w3 = false) {
  if (reels.length > SLOTS) throw new Error("more than " + SLOTS + " reels");
  reels = Array.from({ length: SLOTS }, (_, i) => reels[i] || null);
  for (const r of reels) if (r) valid(r);
  const rs = runs(w3), room = bankRoom(w3);
  const blocks = reels.map((r) => (r ? blocksOf(r) : []));
  let pos = FIRST;
  const place = (n) => {                         // where an item of n bytes goes; past the room it just goes on (to say by how much)
    for (const { at, n: ln } of rs) if (at <= pos && pos < at + ln && pos + n > at + ln) pos = at + ln;
    if (pos < room && pos + n > room) pos = room;
    const here = pos;
    pos += n;
    return here;
  };
  const tables = blocks.map((b) => (b.length ? place(4 * b.length) : 0));
  const offs = blocks.map((b) => b.map((x) => place(x.length + 4)));
  if (pos > room) throw new TooBig(pos - room);
  const bank = new Uint8Array(pos), dv = new DataView(bank.buffer);
  reels.forEach((r, i) => {
    if (!r) return;
    blocks[i].forEach((x, j) => {
      bank.set(x, offs[i][j]);
      dv.setUint32(tables[i] + 4 * j, offs[i][j], true);
    });
    const at = HEAD + i * SLOT;
    for (let c = 0; c < 10; c++) bank[at + c] = c < r.name.length ? r.name.charCodeAt(c) : 0x20;
    bank[at + 10] = r.rate; bank[at + 11] = r.slices.length;
    dv.setUint32(at + 12, r.mulaw.length, true);
    dv.setUint32(at + 16, tables[i], true);
    r.slices.forEach((s, j) => dv.setUint32(at + 20 + 4 * j, s, true));
  });
  bank.set(MAGIC, 0); bank[4] = VERSION; bank[5] = SLOTS;
  dv.setUint32(8, pos, true);
  dv.setUint32(12, crc32(bank, 16, pos), true);
  return bank;
}

// ---- checking ----------------------------------------------------------------------------------------------------

// the slots of a bank (a reel, or null for an empty one); throws an Error naming the rule that fails (as reelbank.check).
// Tables and blocks do not overlap or repeat, so their bytes add up to no more than the bank's after its header: that
// bounds the work (a bank sharing one block among a table's entries, or a table among slots, would be decoded over and
// over). The cheap rules first: the header, the CRC, every slot and its table, before any block is decoded. seen, if
// given, counts the blocks decoded in seen.blocks (for a test).
export function checkBank(bank, w3 = false, seen = null) {
  const rs = runs(w3), room = bankRoom(w3);
  const runOf = (x) => rs.findIndex((r) => r.at <= x && x < r.at + r.n);
  const fail = (m) => { throw new Error(m); };
  if (bank.length < FIRST || MAGIC.some((c, i) => bank[i] !== c)) fail("magic");
  if (bank[4] !== VERSION) fail("version");
  if (bank[5] !== SLOTS) fail("slots");
  const dv = new DataView(bank.buffer, bank.byteOffset, bank.byteLength);
  const length = dv.getUint32(8, true), crc = dv.getUint32(12, true);
  if (!(FIRST <= length && length <= room)) fail("length " + length + " (room " + room + ")");
  if (bank.length < length || crc32(bank, 16, length) !== crc) fail("crc");
  const body = bank.subarray(0, length), bv = new DataView(body.buffer, body.byteOffset, length), taken = [];
  let spent = 0;
  const spend = (n, where) => {
    spent += n;
    if (spent > length - FIRST) fail(where + ": tables and blocks overlap (" + spent + " bytes of them, " + (length - FIRST) + " after the header)");
  };
  for (let i = 0; i < SLOTS; i++) {
    const at = HEAD + i * SLOT, rate = bank[at + 10], ns = bank[at + 11];
    if (rate === 0) { taken.push(null); continue; }
    const n = bv.getUint32(at + 12, true), table = bv.getUint32(at + 16, true);
    const st = Array.from({ length: 16 }, (_, j) => bv.getUint32(at + 20 + 4 * j, true));
    const tag = "slot " + i;
    if (rate > 3) fail(tag + ": rate " + rate);
    for (let c = 0; c < 10; c++) {
      const b = bank[at + c];
      if (!((b >= 0x41 && b <= 0x5A) || (b >= 0x30 && b <= 0x39) || b === 0x20)) fail(tag + ": name");
    }
    if (!(ns >= 1 && ns <= 16)) fail(tag + ": slices " + ns);
    st.length = ns;
    let rising = true;
    for (let j = 1; j < ns; j++) if (st[j] <= st[j - 1]) rising = false;
    if (n < 1 || st[0] !== 0 || !rising || st[ns - 1] >= n) fail(tag + ": starts");
    const nb = Math.ceil(n / BLOCK);
    if (!(FIRST <= table && table < length)) fail(tag + ": table outside [" + FIRST + ", length)");
    if (table + 4 * nb > length) fail(tag + ": table past the length");
    if (runOf(table) !== runOf(table + 4 * nb - 1)) fail(tag + ": table across a run's end");
    spend(4 * nb, tag);
    taken.push({ at, rate, n, table, nb, st, tag });
  }
  const out = [];
  for (const t of taken) {
    if (!t) { out.push(null); continue; }
    const { at, rate, n, table, nb, st, tag } = t;
    const mu = new Uint8Array(nb * BLOCK);
    let shift = null;
    for (let j = 0; j < nb; j++) {
      const a = bv.getUint32(table + 4 * j, true), where = tag + " block " + j;
      if (!(FIRST <= a && a < length)) fail(where + ": outside [" + FIRST + ", length)");
      if ((body[a] >> 5) > 4) fail(where + ": shift " + (body[a] >> 5));
      let x;
      if (seen) seen.blocks++;
      try { x = unpackBlock(body, a); }
      catch (e) { fail(String(e.message).includes("step") ? where + ": " + e.message : where + ": past the length"); }
      if (x.end + 4 > length) fail(where + ": past the length");
      if (runOf(a) !== runOf(x.end + 3)) fail(where + ": straddles the end of a run");
      spend(x.end - a + 4, where);
      mu.set(x.mulaw, j * BLOCK);
      if (shift === null) shift = body[a] >> 5;
    }
    let name = "";
    for (let c = 0; c < 10; c++) name += String.fromCharCode(bank[at + c]);
    out.push({ name: name.replace(/\s+$/, ""), mulaw: mu.slice(0, n), rate, shift, slices: st });
  }
  return out;
}
