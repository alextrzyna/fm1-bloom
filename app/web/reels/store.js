// SPDX-License-Identifier: MPL-2.0
// The Reels page's library: the person's reels, kept in the browser (IndexedDB) and in a file they can save and open
// (.bloomreels). The FM-1 holds only what was loaded; the library holds the sounds the reels are made from, so a rate
// or depth changed later is made again from the sound, not from the worn copy.
//
// What is kept of a reel's sound: its trimmed part and a second each side (so a trim can still move a little after a
// reload), mono, at the rate it was kept at (48 kHz at most), as 16-bit samples. A reel here is
//   {name, rate, shift, gain, normalise, fadeIn, fadeOut, auto, t0, t1, cuts, src: {rate, pcm}}
// with t0, t1 and cuts in seconds of src, and pcm a Float32Array (in memory) or an Int16Array (kept).
//
// The file: "BLOOMREELS", a version byte (1), a zero byte, the JSON's length (u32, little-endian), the JSON (the library
// with each src as {rate, n}), padded with spaces to an even length, then each reel's n samples (int16, little-endian)
// in order.

const DB = "bloom-reels", STORE = "library", KEY = "now", MARGIN = 1;
const MAGIC = "BLOOMREELS", VERSION = 1;

// a reel as it is kept: its sound cut to its trim and the margin, its times moved to match, its samples 16-bit
export function keepable(r) {
  const rate = r.src.rate, a = Math.max(0, Math.floor((r.t0 - MARGIN) * rate)), b = Math.min(r.src.pcm.length, Math.ceil((r.t1 + MARGIN) * rate));
  const pcm = new Int16Array(b - a), off = a / rate;
  for (let i = 0; i < pcm.length; i++) {
    const v = r.src.pcm[a + i];
    pcm[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
  }
  return { name: r.name, rate: r.rate, shift: r.shift, gain: r.gain, normalise: r.normalise, fadeIn: r.fadeIn, fadeOut: r.fadeOut,
           auto: r.auto, t0: r.t0 - off, t1: r.t1 - off, cuts: r.cuts.map((c) => c - off), src: { rate, pcm } };
}

// a kept reel back as samples to work with (a file's too)
function workable(k) {
  const pcm = new Float32Array(k.src.pcm.length);
  for (let i = 0; i < pcm.length; i++) pcm[i] = k.src.pcm[i] / 32767;
  return { ...k, cuts: k.cuts.slice(), src: { rate: k.src.rate, pcm } };
}

function open() {
  return new Promise((ok, no) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => q.result.createObjectStore(STORE);
    q.onsuccess = () => ok(q.result);
    q.onerror = () => no(q.error);
  });
}
function ask(db, mode, f) {
  return new Promise((ok, no) => {
    const t = db.transaction(STORE, mode), q = f(t.objectStore(STORE));
    t.oncomplete = () => ok(q.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}

// {reels, selected} as last saved, or null
export async function loadLibrary() {
  const db = await open();
  try {
    const v = await ask(db, "readonly", (s) => s.get(KEY));
    return v ? { reels: v.reels.map(workable), selected: v.selected } : null;
  } finally { db.close(); }
}

export async function saveLibrary(reels, selected) {
  const db = await open();
  try { await ask(db, "readwrite", (s) => s.put({ version: VERSION, reels: reels.map(keepable), selected }, KEY)); }
  finally { db.close(); }
}

// the library as a .bloomreels file
export function toFile(reels, selected) {
  const kept = reels.map(keepable);
  const meta = { version: VERSION, selected, reels: kept.map((k) => ({ ...k, src: { rate: k.src.rate, n: k.src.pcm.length } })) };
  let json = new TextEncoder().encode(JSON.stringify(meta));
  if (json.length & 1) json = new TextEncoder().encode(JSON.stringify(meta) + " ");
  const head = new Uint8Array(16);
  head.set(Array.from(MAGIC, (c) => c.charCodeAt(0)));
  head[10] = VERSION;
  new DataView(head.buffer).setUint32(12, json.length, true);
  const parts = [head, json];
  for (const k of kept) {                          // (little-endian on every computer the page runs on, but said so)
    const b = new Uint8Array(k.src.pcm.length * 2), dv = new DataView(b.buffer);
    k.src.pcm.forEach((v, i) => dv.setInt16(2 * i, v, true));
    parts.push(b);
  }
  return new Blob(parts, { type: "application/octet-stream" });
}

// a .bloomreels file -> {reels, selected}; throws an Error in words if it is not one
export async function fromFile(file) {
  const b = new Uint8Array(await file.arrayBuffer()), dv = new DataView(b.buffer);
  const bad = () => new Error(`${file.name} is not a reels file.`);
  if (b.length < 16 || String.fromCharCode(...b.subarray(0, 10)) !== MAGIC) throw bad();
  if (b[10] > VERSION) throw new Error(`${file.name} was saved by a newer Reels page.`);
  const n = dv.getUint32(12, true);
  let meta;
  try { meta = JSON.parse(new TextDecoder().decode(b.subarray(16, 16 + n))); } catch (e) { throw bad(); }
  let at = 16 + n;
  const reels = [];
  for (const m of meta.reels || []) {
    if (at + 2 * m.src.n > b.length) throw bad();
    const pcm = new Int16Array(m.src.n);
    for (let i = 0; i < pcm.length; i++) pcm[i] = dv.getInt16(at + 2 * i, true);
    at += 2 * m.src.n;
    reels.push(workable({ ...m, src: { rate: m.src.rate, pcm } }));
  }
  return { reels, selected: meta.selected ?? 0 };
}
