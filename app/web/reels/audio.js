// SPDX-License-Identifier: MPL-2.0
// The Reels page's sound work, before the packer: a file read into plain samples, then a reel's sound made from them.
// A sound is kept as it came (mono, at most 48 kHz, at most KEEP seconds); a reel's samples are made from it each time
// its trim, rate or shaping changes, so nothing is lost by trying a setting and going back.
//
// The way a reel is made follows tools/reelbank.py's from_wav (which follows tools/reels.py, the films'): mono,
// high-passed at 90 Hz, low-passed, resampled to the films' rate (a third of the FM-1's 44,117.6 Hz, rounded as the
// reference rounds it), then for a slower reel low-passed again and taken down by the mean of 2 or 3 samples. The
// resampling is the browser's own (an OfflineAudioContext), always to the films' rate: some browsers refuse a context
// below 8 kHz, so the slower rates are reached here rather than there.

export const OUT_RATE = 44117.6;                 // the FM-1's output
export const FILM_RATE = Math.round(OUT_RATE / 3);   // 14,706: a reel's samples a second at rate 1 (2 and 3 divide it)
export const KEEP = 75;                          // seconds of a sound kept: more than the whole tape holds at its most worn
export const KEEP_RATE = 48000;                  // the most a kept sound's rate is
const BIG_WAV = 32 << 20, TOO_BIG = 200 << 20;   // a WAV this big is read only as far as KEEP; anything else this big, not at all

// words for a person, not a stack: thrown when a sound cannot be taken
export class Refused extends Error {}

function decodeWith(ctx, buf) {                  // (Safari's older decodeAudioData answers only by callback)
  return new Promise((ok, no) => {
    const p = ctx.decodeAudioData(buf, ok, no);
    if (p && p.then) p.then(ok, no);
  });
}

export function mono(ab) {                       // an AudioBuffer's channels, averaged
  const n = ab.length, c = ab.numberOfChannels, out = new Float32Array(n);
  for (let ch = 0; ch < c; ch++) {
    const d = ab.getChannelData(ch);
    for (let i = 0; i < n; i++) out[i] += d[i];
  }
  if (c > 1) for (let i = 0; i < n; i++) out[i] /= c;
  return out;
}

// A WAV's header: {rate, align, data (where its samples start), size (their bytes)}, or null for anything else.
function wavHeader(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (at) => String.fromCharCode(...b.subarray(at, at + 4));
  if (b.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let at = 12, rate = 0, align = 0;
  while (at + 8 <= b.length) {
    const id = tag(at), n = dv.getUint32(at + 4, true);
    if (id === "fmt ") { rate = dv.getUint32(at + 12, true); align = dv.getUint16(at + 20, true); }
    if (id === "data") return rate && align ? { rate, align, data: at + 8, size: n } : null;
    at += 8 + n + (n & 1);
  }
  return null;
}

// a file -> {pcm, rate, seconds (the whole file's), kept (seconds kept)}; throws Refused with the reason in words.
// Decoded at 48 kHz (the browser resamples whatever rate the file has), averaged to mono, cut at KEEP seconds.
export async function decodeFile(file) {
  let buf, whole = 0;
  if (file.size === 0) throw new Refused(`${file.name} is empty.`);
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const wav = wavHeader(head);
  if (wav && file.size > BIG_WAV) {              // a long WAV: its header and the first KEEP seconds, as a WAV of its own
    whole = Math.min(wav.size, file.size - wav.data) / (wav.rate * wav.align);
    const keep = Math.min(wav.size, file.size - wav.data, Math.ceil(KEEP * wav.rate) * wav.align);
    const b = new Uint8Array(await file.slice(0, wav.data + keep).arrayBuffer()), dv = new DataView(b.buffer);
    dv.setUint32(4, b.length - 8, true);
    dv.setUint32(wav.data - 4, keep, true);
    buf = b.buffer;
  } else if (file.size > TOO_BIG) {
    throw new Refused(`${file.name} is too big to open here (${Math.round(file.size / 1048576)} MB). Cut a piece of it under ten minutes long first.`);
  } else {
    buf = await file.arrayBuffer();
  }
  let ab;
  try {
    ab = await decodeWith(new OfflineAudioContext(1, 1, KEEP_RATE), buf);
  } catch (e) {
    throw new Refused(`${file.name} cannot be read as sound. A WAV, MP3, OGG or FLAC file will do.`);
  }
  const pcm = mono(ab), seconds = whole || pcm.length / KEEP_RATE;
  const kept = Math.min(pcm.length, KEEP * KEEP_RATE);
  return { pcm: kept < pcm.length ? pcm.slice(0, kept) : pcm, rate: KEEP_RATE, seconds, kept: kept / KEEP_RATE };
}

// a whole file's bytes (the archive's: a film's sound may be twenty minutes) -> an AudioBuffer at `rate`, or Refused.
// Not cut at KEEP: the part to keep is chosen afterwards (monoPart). The archive's are decoded at 16 kHz, enough for a
// reel (its sound is low-passed at 6.4 kHz) and a third of the memory of 48 kHz.
export async function decodeWhole(buf, rate, name) {
  try { return await decodeWith(new OfflineAudioContext(1, 1, rate), buf); }
  catch (e) { throw new Refused(`This browser could not read the sound in ${name}.`); }
}

// seconds `from` to `to` of an AudioBuffer, its channels averaged
export function monoPart(ab, from, to) {
  const a = Math.max(0, Math.floor(from * ab.sampleRate)), b = Math.min(ab.length, Math.ceil(to * ab.sampleRate));
  const out = new Float32Array(Math.max(0, b - a)), c = ab.numberOfChannels;
  for (let ch = 0; ch < c; ch++) {
    const d = ab.getChannelData(ch);
    for (let i = 0; i < out.length; i++) out[i] += d[a + i];
  }
  if (c > 1) for (let i = 0; i < out.length; i++) out[i] /= c;
  return out;
}

// samples at one rate -> another, by the browser's resampler (for a sound brought at more than KEEP_RATE)
export async function resample(pcm, from, to) {
  const n = Math.max(1, Math.ceil(pcm.length * to / from));
  const ctx = new OfflineAudioContext(1, n, to), b = ctx.createBuffer(1, pcm.length, from);
  b.getChannelData(0).set(pcm);
  const s = ctx.createBufferSource();
  s.buffer = b; s.connect(ctx.destination); s.start();
  return (await ctx.startRendering()).getChannelData(0).slice();
}

// a sound's samples from `from` to `to` (seconds) at the films' rate, filtered as the films were (90 Hz to 6.4 kHz)
export async function atFilmRate(pcm, rate, from, to) {
  const a = Math.max(0, Math.floor(from * rate)), b = Math.min(pcm.length, Math.ceil(to * rate));
  const part = pcm.subarray(a, Math.max(a + 1, b));
  const n = Math.max(1, Math.round(part.length * FILM_RATE / rate));
  const ctx = new OfflineAudioContext(1, n, FILM_RATE), buf = ctx.createBuffer(1, part.length, rate);
  buf.getChannelData(0).set(part);
  const s = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter();
  s.buffer = buf;
  hp.type = "highpass"; hp.frequency.value = 90; hp.Q.value = Math.SQRT1_2;
  lp.type = "lowpass"; lp.frequency.value = 6400; lp.Q.value = Math.SQRT1_2;
  s.connect(hp).connect(lp).connect(ctx.destination);
  s.start();
  return (await ctx.startRendering()).getChannelData(0).slice();
}

// a two-pole low-pass (RBJ's, Butterworth), in place
function lowpass(x, rate, f) {
  const w = 2 * Math.PI * f / rate, al = Math.sin(w) / (2 * Math.SQRT1_2), c = Math.cos(w), a0 = 1 + al;
  const b0 = (1 - c) / 2 / a0, b1 = (1 - c) / a0, a1 = -2 * c / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
  }
}

// the films' rate -> a reel's (div 1, 2 or 3): low-passed twice at 0.45 of the new rate (from_wav's cut), then the
// mean of each div samples
export function toReelRate(film, div) {
  if (div === 1) return film;
  const x = Float32Array.from(film), f = 0.45 * FILM_RATE / div;
  lowpass(x, FILM_RATE, f);
  lowpass(x, FILM_RATE, f);
  const out = new Float32Array(Math.max(1, Math.floor(x.length / div)));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let j = 0; j < div; j++) s += x[i * div + j] || 0;
    out[i] = s / div;
  }
  return out;
}

// a reel's samples shaped: normalised to 0.97 as the films are (or not), the gain (dB) on top, short fades at its
// ends (ms), held inside +-1
export function shape(x, rate, { normalise, gain, fadeIn, fadeOut }) {
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const g = (normalise && peak > 1e-9 ? 0.97 / peak : 1) * Math.pow(10, gain / 20);
  const out = new Float32Array(x.length), fi = Math.round(fadeIn * rate / 1000), fo = Math.round(fadeOut * rate / 1000);
  for (let i = 0; i < x.length; i++) {
    let v = x[i] * g;
    if (i < fi) v *= i / fi;
    if (x.length - 1 - i < fo) v *= (x.length - 1 - i) / fo;
    out[i] = v > 1 ? 1 : v < -1 ? -1 : v;
  }
  return out;
}

// a sound's highest and lowest sample in each of `cols` columns, for drawing
export function peaks(pcm, cols) {
  const lo = new Float32Array(cols), hi = new Float32Array(cols), per = pcm.length / cols;
  for (let c = 0; c < cols; c++) {
    let a = 0, b = 0;
    const end = Math.min(pcm.length, Math.ceil((c + 1) * per));
    for (let i = Math.floor(c * per); i < end; i++) { const v = pcm[i]; if (v < a) a = v; if (v > b) b = v; }
    lo[c] = a; hi[c] = b;
  }
  return { lo, hi };
}
