// SPDX-License-Identifier: MPL-2.0
// The Reels page: a person's sounds made into reels for BLOOM's tape. Bring a sound (a file, the microphone; the
// archive later), trim it, cut it into slices, choose its rate and depth, see what it takes of the tape, and hear it
// through dsp/tape.c itself (tape.wasm). bank.js makes the bank's bytes; audio.js the samples; store.js keeps them.
//
// A reel here keeps its sound as it came (audio.js KEEP) and makes everything else from it: its samples at the films'
// rate when its trim changes (the browser's resampler, so that is the slow step, and the silence rule runs then), its
// samples at its own rate, shaped, and its mu-law when a setting changes, and its size (bank.js reelSize) each time.
// Slices are kept as times in the sound and become the bank's starts at the reel's rate.
//
// Loading (link.js): the bank onto an FM-1 over USB or into the emulator in another tab, read back from either, or
// cleared. The room is the FM-1's once one has answered (a firmware may have more or less of it than this page's
// 155,432); a reel read back keeps the FM-1's bytes as they are until a setting that makes its sound again changes.
//
// The archive (archive.js): items on archive.org marked public domain, found by words; an item's transcript searched
// and a passage of it chosen; its sound fetched whole (archive.org sends no part of a file), decoded, and only the
// passage and a few seconds around it kept. A reel made so records its source, and the sources of the reels on the
// tape are listed and can be copied as credits.
//
// For the tests and the later parts: window.reelsPage = {addAudio(float32, sampleRate, name, {t0, t1, source}) -> the
// reel's place, bank() -> the bank's bytes (null when there is nothing, or it does not fit, or a reel is still being
// made), state(), render(frames, {reel, note, vel, bank}) -> the preview's samples at 44,117.6 Hz, level() -> how loud
// the preview sounds now, credits() -> the sources as plain text}.
import { buildBank, reelSize, mulaw, linear, pauseSlices, bankRoom, checkBank } from "./bank.js?v=0.7";
import { decodeFile, decodeWhole, wavSeconds, mono, resample, atFilmRate, toReelRate, shape, peaks, Refused, FILM_RATE, KEEP, KEEP_RATE } from "./audio.js?v=0.7";
import { loadLibrary, saveLibrary, clearLibrary, toFile, fromFile } from "./store.js?v=0.7";
import { link, LinkError, emuHere, hasMidi } from "./link.js?v=0.7";
import * as archive from "./archive.js?v=0.7";

const HEAD = 720, MOST_REELS = 8, MOST_SLICES = 16;
let ROOM = bankRoom(false), W3 = false;          // the tape's room: this page's, or the FM-1's once one answers
const KEYS = "awsedftgyhujkolp";                 // a piano's keys on a computer's: a semitone, a slice
const FIRST_NOTE = 36, TP_ONESHOT = 9;           // (dsp/tape.h)
const BITS = { 0: 8, 2: 6, 3: 5, 4: 4 }, RATE_WORD = { 1: "film rate", 2: "half rate", 3: "third rate" };
const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const secs = (s) => (s < 10 ? s.toFixed(2) : s.toFixed(1)) + " s";
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const cleanName = (s) => s.toUpperCase().replace(/[^A-Z0-9 ]/g, "").replace(/^ +/, "").slice(0, 10);

let reels = [], sel = -1, nextId = 1;
let built = null, used = HEAD, over = 0, heard = null;     // the bank as it stands; what the preview has
let faulty = false;                                         // TAPE here would not read the bank this page built

// ---- a reel ------------------------------------------------------------------------------------------------------

// a reel of a sound (src: {pcm, rate}); o: settings to start from, checked already (fromKept), of these only
function newReel(src, name, o = {}) {
  const r = { t0: 0, t1: src.pcm.length / src.rate, gain: 0, normalise: true, fadeIn: 3, fadeOut: 20, rate: 1, shift: 0, cuts: [], drop: [], auto: true, source: null };
  for (const k of Object.keys(r)) if (k in o) r[k] = o[k];
  return Object.assign(r, { id: nextId++, name, src, film: null, x: null, mu: null, size: 0, starts: [0], making: 0 });
}

// a reel kept in the browser or a file (store.js: its sound checked, nothing else) -> a reel, each setting that is not
// one the page makes put back to its start and named in `fixed`
function fromKept(k, fixed) {
  const dur = k.src.pcm.length / k.src.rate, said = [], num = (v) => typeof v === "number" && Number.isFinite(v);
  const pick = (v, ok, dflt, what) => { if (ok(v)) return v; said.push(what); return dflt; };
  const raw = typeof k.name === "string" ? k.name : "", name = cleanName(raw).trim();
  if (name !== raw.toUpperCase().trim()) said.push("its name");   // (not for small letters or spaces at its ends)
  const o = {
    rate: pick(k.rate, (v) => [1, 2, 3].includes(v), 1, "its rate"),
    shift: pick(k.shift, (v) => [0, 2, 3, 4].includes(v), 0, "its depth"),
    gain: pick(k.gain, (v) => num(v) && v >= -18 && v <= 12, 0, "its gain"),
    fadeIn: pick(k.fadeIn, (v) => num(v) && v >= 0 && v <= 300, 3, "its fade in"),
    fadeOut: pick(k.fadeOut, (v) => num(v) && v >= 0 && v <= 500, 20, "its fade out"),
    normalise: pick(k.normalise, (v) => typeof v === "boolean", true, "its normalising"),
    auto: pick(k.auto, (v) => typeof v === "boolean", true, "its cuts"),
  };
  // (store.js moves the times by the margin it cut off, so an end at the sound's end may come back a rounding past it)
  const ROUNDING = 1e-6;
  if (num(k.t0) && num(k.t1) && k.t0 >= -ROUNDING && k.t1 <= dur + ROUNDING && k.t1 - k.t0 >= 0.01) {
    o.t0 = Math.max(0, k.t0); o.t1 = Math.min(dur, k.t1);
  }
  else { o.t0 = 0; o.t1 = dur; said.push("its trim"); }
  o.source = k.source == null ? null : cleanSource(k.source);
  if (k.source != null && !o.source) said.push("its source");
  const cuts = Array.isArray(k.cuts) ? k.cuts : [];
  o.cuts = [...new Set(cuts.filter((c) => num(c) && c > o.t0 + 0.005 && c < o.t1 - 0.005))].sort((a, b) => a - b).slice(0, MOST_SLICES - 1);
  if (!Array.isArray(k.cuts) || o.cuts.length !== cuts.length) { if (!said.includes("its cuts")) said.push("its cuts"); }
  o.drop = Array.isArray(k.drop) ? k.drop.filter((c) => num(c) && c > o.t0 && c < o.t1).slice(0, MOST_SLICES) : [];   // (slices left out)
  const r = newReel(k.src, name, o);
  if (said.length) fixed.push(`${nameOf(r, reels.length)} (${said.join(", ")})`);
  return r;
}
// a source as the archive's reels record it (an item marked free, its title on one line, its page on archive.org),
// or null: from a library or a file, which may hold anything
function cleanSource(s) {
  if (!s || typeof s !== "object" || !archive.goodId(s.id) || typeof s.title !== "string" || s.title.length > 320 ||
      !archive.isFree(s.licence) || s.url !== archive.DETAILS + s.id) return null;
  const title = s.title.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/ +/g, " ").trim();
  return title ? { id: s.id, title, licence: s.licence, url: s.url } : null;
}
const reelRate = (r) => FILM_RATE / r.rate;
const seconds = (r) => (r.mu ? r.mu.length / reelRate(r) : r.t1 - r.t0);
const nameOf = (r, i) => r.name.trim() || "REEL " + (i + 1);
const bankReel = (r, i) => ({ name: nameOf(r, i), mulaw: r.mu, rate: r.rate, shift: r.shift, slices: r.starts });

// the trim changed, or the sound is new: its samples at the films' rate (the browser's, so later), its cuts by silence
// if they are still the automatic ones, then the rest
async function remake(r) {
  const v = ++r.making;
  $("busy").hidden = r !== reels[sel];
  const film = await atFilmRate(r.src.pcm, r.src.rate, r.t0, r.t1);
  if (v !== r.making || !reels.includes(r)) return;
  r.film = film;
  r.making = 0;
  if (r.auto) r.cuts = silenceCuts(r);
  derive(r);
  update();
}

// the silence rule that hears the noise floor (bank.js pauseSlices: the films' rule on a clean sound) at the films'
// rate: at the slower rates it finds too few. r.heard: the floor and the level it cut under, when the noise set it
function silenceCuts(r) {
  r.heard = null;
  if (r.film.length < 0.01 * FILM_RATE) return [];
  const p = pauseSlices(r.film, FILM_RATE, MOST_SLICES);
  if (p.top > 0 && p.limit > p.top * 0.045 * 1.001) r.heard = { floor: 20 * Math.log10(p.floor / p.top), limit: 20 * Math.log10(p.limit / p.top) };
  return p.cuts.slice(1).map((c) => r.t0 + c / FILM_RATE);
}

// rate, gain, normalise or fades changed: the reel's samples, its mu-law, its starts, its size. A reel read from the
// FM-1 has its bytes from there as long as nothing that makes them again has changed (or has been put back)
function derive(r) {
  if (r.making) return;                          // (remake derives it when its new samples come)
  const k = keptFilm(r);
  r.cutOut = !!k;
  if (r.asRead && soundKey(r) === r.asRead.key) r.mu = r.asRead.mu;
  else r.mu = mulaw(shape(toReelRate(k ? k.film : r.film, r.rate), reelRate(r), r));
  if (!k) return starts(r);
  const n = r.mu.length, s = [0];                // (slices left out: a start where each kept one begins)
  for (const at of k.starts.slice(1)) {
    const v = Math.round(at / r.rate);
    if (v > s[s.length - 1] && v < n && s.length < MOST_SLICES) s.push(v);
  }
  r.starts = s;
  r.size = reelSize(bankReel(r, 0));
}
const soundKey = (r) => JSON.stringify([r.t0, r.t1, r.gain, r.normalise, r.fadeIn, r.fadeOut, r.rate, r.drop]);

// The trim's slices as pieces of the sound, in its seconds: {a, b, out}. A piece is left out when one of r.drop's
// times is inside it (so a cut moved, added or taken away keeps what was left out where it was). One is always kept.
function pieces(r) {
  const ts = [r.t0, ...r.cuts.filter((c) => c > r.t0 && c < r.t1).sort((a, b) => a - b).slice(0, MOST_SLICES - 1), r.t1], out = [];
  for (let i = 0; i + 1 < ts.length; i++) out.push({ a: ts[i], b: ts[i + 1], out: r.drop.some((d) => d >= ts[i] && d < ts[i + 1]) });
  if (out.every((p) => p.out)) out[0].out = false;
  return out;
}
// the kept pieces end to end, at the films' rate, and where each begins there (null: none is left out). A kept piece
// next to one left out fades over 3 ms at that end, so the join does not click.
function keptFilm(r) {
  const ps = pieces(r);
  r.drop = ps.filter((p) => p.out).map((p) => (p.a + p.b) / 2);
  if (!r.drop.length) return null;
  const at = (t) => Math.max(0, Math.min(r.film.length, Math.round((t - r.t0) * FILM_RATE)));
  const film = new Float32Array(ps.reduce((n, p) => n + (p.out ? 0 : at(p.b) - at(p.a)), 0)), begins = [], edge = Math.round(0.003 * FILM_RATE);
  let w = 0;
  ps.forEach((p, i) => {
    if (p.out) return;
    const a = at(p.a), len = at(p.b) - a, e = Math.min(edge, len >> 1);
    film.set(r.film.subarray(a, a + len), w);
    if (i > 0 && ps[i - 1].out) for (let k = 0; k < e; k++) film[w + k] *= k / e;
    if (i + 1 < ps.length && ps[i + 1].out) for (let k = 0; k < e; k++) film[w + len - 1 - k] *= k / e;
    begins.push(w);
    w += len;
  });
  return { film, starts: begins };
}

// a reel of the bank read back (bank.js checkBank's slot): its sound is its mu-law decoded, at its own rate, with
// nothing done to it; its cuts are its starts
function fromBank(k) {
  const rate = FILM_RATE / k.rate, pcm = linear(k.mulaw);
  const r = newReel({ pcm, rate }, cleanName(k.name).trim(), { t0: 0, t1: pcm.length / rate, gain: 0, normalise: false, fadeIn: 0,
    fadeOut: 0, rate: k.rate, shift: k.shift, cuts: k.slices.slice(1).map((s) => s / rate), auto: false });
  r.asRead = { mu: k.mulaw, key: soundKey(r) };
  return r;
}
function restart(r) {                            // the cuts changed: the starts (with slices left out, the samples too)
  if (r.making) return;                          // (not the new trim's starts on the old trim's samples: remake does it)
  if (r.cutOut || r.drop.length) derive(r);
  else starts(r);
}
function starts(r) {                             // the cuts as the bank's starts: rising, inside the reel, 16 at most
  const n = r.mu.length, s = [0];
  for (const c of r.cuts.slice().sort((a, b) => a - b)) {
    const v = Math.round((c - r.t0) * reelRate(r));
    if (v > s[s.length - 1] && v < n && s.length < MOST_SLICES) s.push(v);
  }
  r.starts = s;
  r.size = reelSize(bankReel(r, 0));
}

// ---- the bank ----------------------------------------------------------------------------------------------------

// the bank of every reel made so far, what it uses of the room, and by how much it is over; what the preview plays
// (the whole bank, or over the limit the chosen reel alone in its place)
// (the preview's TAPE knows only this page's windows, not W3: with W3 it hears the same reels laid out without it)
function layout() {
  const slots = reels.map((r, i) => (r.mu ? bankReel(r, i) : null));
  built = null; over = 0;
  try { built = buildBank(slots, W3); used = built.length; }
  catch (e) { if (e.tooBigBy === undefined) throw e; over = e.tooBigBy; used = bankRoom(W3) + over; }
  if (used > ROOM) { over = used - ROOM; built = null; }   // (an FM-1 with less room than its windows: the bank to its end)
  const heardAs = (s) => { try { return buildBank(s); } catch (e) { return null; } };
  let pv = built && W3 ? heardAs(slots) : built;
  if (!pv && reels[sel] && reels[sel].mu) pv = heardAs(reels.map((r, i) => (i === sel ? slots[i] : null)));
  return pv;
}
const made = (r) => !!r.mu && !r.making;          // (while it is made again its samples are the old trim's)
const allMade = () => reels.length > 0 && reels.every(made);

// ---- what the page shows -----------------------------------------------------------------------------------------

function update(keep = true) {
  const pv = layout();
  document.body.classList.toggle("empty", reels.length === 0);
  drawMeter();
  drawList();
  drawEditor();
  drawLoad();
  drawSources();
  hear(pv);
  if (keep) changed();
}

function drawMeter() {
  const m = $("meter"), total = Math.max(ROOM, used), pc = (n) => (100 * n / total).toFixed(3) + "%";
  m.textContent = "";
  const seg = (cls, at, n, label) => {
    const d = document.createElement("div");
    d.className = "seg " + cls;
    d.style.left = pc(at); d.style.width = pc(n);
    if (label && n / total * m.clientWidth > 7.5 * label.length + 16) d.textContent = label;   // (a name only where it fits)
    m.append(d);
  };
  let at = 0;
  seg("head", 0, HEAD);
  at = HEAD;
  reels.forEach((r, i) => {
    if (!r.mu) return;
    seg((i % 2 ? "b" : "a") + (i === sel ? " sel" : ""), at, r.size, nameOf(r, i));
    at += r.size;
  });
  if (over) seg("past", ROOM, over);              // (the words below say by how much)
  const end = document.createElement("div");
  end.className = "end"; end.style.left = `calc(${pc(ROOM)} - 2px)`;
  if (over) m.append(end);
  m.setAttribute("aria-valuemax", String(ROOM));
  m.setAttribute("aria-valuenow", String(Math.min(used, ROOM)));
  m.setAttribute("aria-valuetext", over ? `over by ${fmt(over)} bytes` : `${fmt(used)} of ${fmt(ROOM)} bytes`);
  $("tape").classList.toggle("over", over > 0);
  const r = reels[sel], bps = r && r.mu && seconds(r) > 0 ? r.size / seconds(r) : 0, who = r ? nameOf(r, sel) : "";
  if (!reels.length) {
    $("meter-text").innerHTML = `Empty: <strong>${fmt(ROOM)}</strong> bytes of tape.`;
    $("meter-left").textContent = "As the films are recorded that is about 13 s of sound. Worn down to a third of the rate and 4 bits, about a minute.";
  } else if (over) {
    $("meter-text").innerHTML = `<strong>Over by ${fmt(over)} bytes</strong> (${fmt(used)} of ${fmt(ROOM)}).`;
    $("meter-left").textContent = (bps ? `That is about ${secs(over / bps)} of ${who} at its wear. ` : "") +
      "Wear the reels more, trim them, or take one off.";
  } else {
    $("meter-text").innerHTML = `<strong>${fmt(used)}</strong> of ${fmt(ROOM)} bytes.`;
    $("meter-left").textContent = `${fmt(ROOM - used)} left` + (bps ? `: about ${secs((ROOM - used) / bps)} more at ${who}'s wear.` : ".");
  }
}

function drawList() {
  const ol = $("reels"), had = document.activeElement && ol.contains(document.activeElement) ?
    [document.activeElement.closest("li")?.dataset.id, document.activeElement.dataset.act || "pick"] : null;
  ol.textContent = "";
  if (reels.length) $("play-first").textContent = nameOf(reels[0], 0);
  reels.forEach((r, i) => {
    const li = document.createElement("li"), name = nameOf(r, i);
    li.dataset.id = r.id;
    li.setAttribute("aria-current", String(i === sel));
    li.innerHTML = `<span class="slot" title="Sound ${81 + i} on the FM-1 (REEL ${6 + i} of a TAPE sound)">${81 + i}</span>
      <button type="button" class="pick" data-act="pick"><span class="name"><i class="sw ${i % 2 ? "b" : "a"}"></i></span><span class="what num"></span><span class="what num"></span></button>
      <span class="acts"><button type="button" data-act="up">↑</button><button type="button" data-act="down">↓</button><button type="button" data-act="del">×</button></span>`;
    li.querySelector(".name").append(name);
    const [w1, w2] = li.querySelectorAll(".what");
    w1.textContent = r.mu ? `${secs(seconds(r))} · ${fmt(r.size)} bytes` : "making…";
    w2.textContent = r.mu ? `${RATE_WORD[r.rate]} · ${BITS[r.shift]} bits` : "";
    li.querySelector(".pick").setAttribute("aria-label", `${name}, sound ${81 + i}: ${w1.textContent}, ${w2.textContent}`);
    const [up, down, del] = li.querySelectorAll(".acts button");
    up.setAttribute("aria-label", `Move ${name} up`); up.disabled = i === 0;
    down.setAttribute("aria-label", `Move ${name} down`); down.disabled = i === reels.length - 1;
    del.setAttribute("aria-label", `Take ${name} off the tape`);
    ol.append(li);
  });
  if (had) ol.querySelector(`li[data-id="${had[0]}"] [data-act="${had[1]}"]`)?.focus();
}

function drawLoad() {
  const why = $("load-why"), none = over > 0 || !allMade() || faulty;
  $("load").disabled = none || lk.busy || !hasMidi();
  $("try-emu").disabled = none || lk.busy;
  if (!reels.length) why.textContent = "Bring a sound first.";
  else if (over) why.textContent = `Over the end of the tape by ${fmt(over)} bytes: it loads once it fits.`;
  else if (!allMade()) why.textContent = "A reel is still being made…";
  else if (faulty) why.textContent = "This page's own TAPE would not read the bank it made (a fault in this page), so it is not loaded.";
  else why.textContent = "";
  drawLink();
}

// ---- the reel being worked on ------------------------------------------------------------------------------------

function drawEditor() {
  const r = reels[sel];
  $("edit").hidden = !r;
  if (!r) return;
  if (document.activeElement !== $("name")) $("name").value = r.name;
  $("gain").value = r.gain; $("gain-v").textContent = (r.gain > 0 ? "+" : "") + r.gain + " dB";
  $("fadein").value = r.fadeIn; $("fadein-v").textContent = r.fadeIn + " ms";
  $("fadeout").value = r.fadeOut; $("fadeout-v").textContent = r.fadeOut + " ms";
  $("normalise").checked = r.normalise;
  document.querySelector(`input[name=rate][value="${r.rate}"]`).checked = true;
  document.querySelector(`input[name=depth][value="${r.shift}"]`).checked = true;
  $("busy").hidden = !r.making;
  $("slice-count").textContent = `${r.starts.length} slice${r.starts.length > 1 ? "s" : ""} of ${MOST_SLICES} at most` +
    (r.auto && r.heard ? `. Noise under it, ${Math.round(-r.heard.floor)} dB below its loudest: cut where it falls to ${Math.round(-r.heard.limit)} dB below` : "");
  $("cut-add").disabled = r.cuts.length >= MOST_SLICES - 1;
  if (r.mu) {
    const s = seconds(r), bps = r.size / s;
    $("size").innerHTML = `<strong>${fmt(r.size)} bytes</strong> for ${secs(s)}: ${Math.round(100 * r.size / (ROOM - HEAD))} % of the tape. ` +
      `At this wear the whole tape would hold ${secs((ROOM - HEAD) / bps)}.`;
  } else $("size").textContent = "";
  drawPieces();
  drawWave();
  drawKeys();
}

// the slices as rows: each can be heard (plainly, from the sound as it was brought) and left out of the reel
function drawPieces() {
  const r = reels[sel], ps = r.film && !r.making ? pieces(r) : [], box = $("pieces"), kept = ps.filter((p) => !p.out);
  $("pieces-box").hidden = ps.length < 2;
  box.textContent = "";
  if (ps.length < 2) return;
  $("pieces-say").textContent = (kept.length === ps.length ? `All ${ps.length} slices are in the reel` : `${kept.length} of ${ps.length} slices are in the reel`) +
    `: ${secs(kept.reduce((s, p) => s + p.b - p.a, 0))}. Leave out the ones you do not want: the reel is the kept ones end to end, and each is a key.`;
  let key = 0;
  ps.forEach((p, i) => {
    const li = document.createElement("li"), id = `piece-${i}`;
    li.className = p.out ? "out" : "";
    li.innerHTML = `<label for="${id}"><input type="checkbox" id="${id}"> Slice ${i + 1}</label>
      <span class="when num">${secs(p.b - p.a)}, from ${secs(p.a)} · ${p.out ? "left out" : "key " + ++key}</span><button type="button"></button>`;
    const box1 = li.querySelector("input"), hear = li.querySelector("button");
    box1.checked = !p.out;
    box1.addEventListener("change", () => {
      const now = pieces(r);
      if (!(now[i].out || now.filter((q) => !q.out).length > 1)) { box1.checked = true; return; }   // (one is always kept)
      if (now[i].out) r.drop = r.drop.filter((d) => !(d >= now[i].a && d < now[i].b));
      else r.drop.push((now[i].a + now[i].b) / 2);
      derive(r);
      update();
      $(id)?.focus();
    });
    hear.textContent = plain.on.has("p" + i) ? "Stop" : "Hear";
    hear.setAttribute("aria-label", `Hear slice ${i + 1}`);
    hear.addEventListener("click", () => hearPiece(i));
    box.append(li);
  });
}
function hearPiece(i) {
  const r = reels[sel], p = r && r.film && pieces(r)[i], was = plain.on.get("p" + i);
  for (const [k, src] of plain.on) if (String(k).startsWith("p")) { plain.on.delete(k); try { src.stop(); } catch (e) { /* (ended) */ } }
  if (was || !p) return drawPieces();
  plain.ctx ||= new AudioContext();
  plain.ctx.resume();
  if (plain.filmOf !== r.film) {
    plain.film = plain.ctx.createBuffer(1, Math.max(1, r.film.length), FILM_RATE);
    plain.film.copyToChannel(r.film, 0);
    plain.filmOf = r.film;
  }
  const src = plain.ctx.createBufferSource();
  src.buffer = plain.film;
  src.connect(plain.ctx.destination);
  src.onended = () => { if (plain.on.get("p" + i) === src) { plain.on.delete("p" + i); drawPieces(); } };
  src.start(0, p.a - r.t0, p.b - p.a);
  plain.on.set("p" + i, src);
  drawPieces();
}

let peakCache = null;
function drawWave(marks = true) {
  const r = reels[sel], cv = $("canvas"), w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!r || !w) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const cols = Math.round(w * dpr);
  if (!peakCache || peakCache.src !== r.src || peakCache.cols !== cols) peakCache = { src: r.src, cols, ...peaks(r.src.pcm, cols) };
  const g = cv.getContext("2d"), css = getComputedStyle(document.documentElement), dur = r.src.pcm.length / r.src.rate;
  const X = (t) => t / dur * cols, mid = cv.height / 2, sc = mid * 0.92;
  g.clearRect(0, 0, cv.width, cv.height);
  const cuts = [r.t0, ...r.cuts.filter((c) => c > r.t0 && c < r.t1).sort((a, b) => a - b), r.t1];
  g.fillStyle = css.getPropertyValue("--tint");
  for (let i = 0; i + 1 < cuts.length; i += 2) g.fillRect(X(cuts[i]), 0, X(cuts[i + 1]) - X(cuts[i]), cv.height);
  g.fillStyle = css.getPropertyValue("--wave");
  let top = 0;
  for (let c = 0; c < cols; c++) top = Math.max(top, peakCache.hi[c], -peakCache.lo[c]);
  const k = r.normalise && top > 1e-9 ? 1 / top : 1;
  for (let c = 0; c < cols; c++) {
    const a = Math.max(-1, peakCache.lo[c] * k), b = Math.min(1, peakCache.hi[c] * k);
    g.fillRect(c, mid - b * sc, 1, Math.max(1, (b - a) * sc));
  }
  g.globalAlpha = 0.72;                          // (the slices left out: washed over)
  g.fillStyle = css.getPropertyValue("--ground");
  if (r.drop.length) for (const p of pieces(r)) if (p.out) g.fillRect(X(p.a), 0, X(p.b) - X(p.a), cv.height);
  g.globalAlpha = 1;
  if (!marks) return;
  const pc = (t) => (100 * t / dur) + "%";
  $("out-l").style.left = "0"; $("out-l").style.width = pc(r.t0);
  $("out-r").style.left = pc(r.t1); $("out-r").style.right = "0";
  $("trim-l").style.left = pc(r.t0); $("trim-r").style.left = pc(r.t1);
  for (const [id, t, word] of [["trim-l", r.t0, "starts at"], ["trim-r", r.t1, "ends at"]]) {
    const el = $(id);
    el.setAttribute("aria-valuemin", "0"); el.setAttribute("aria-valuemax", dur.toFixed(2)); el.setAttribute("aria-valuenow", t.toFixed(2));
    el.setAttribute("aria-valuetext", `${word} ${t.toFixed(2)} s`);
  }
  $("lengths").textContent = `${secs(r.t1 - r.t0)} of ${secs(dur)}`;
  drawCuts(r, pc);
}

function drawCuts(r, pc) {
  const box = $("cuts"), list = r.cuts.map((t, i) => [t, i]).filter(([t]) => t > r.t0 && t < r.t1).sort((a, b) => a[0] - b[0]);
  box.textContent = "";
  const add = (t, n, i) => {
    const d = document.createElement("div");
    d.className = "cut" + (i < 0 ? " first" : "");
    d.style.left = pc(t);
    d.innerHTML = `<span>${n}</span>`;
    if (i >= 0) {
      d.tabIndex = 0;
      d.dataset.i = i;
      d.setAttribute("role", "slider");
      d.setAttribute("aria-label", `Slice ${n} starts`);
      d.setAttribute("aria-valuemin", "0"); d.setAttribute("aria-valuemax", (r.t1 - r.t0).toFixed(2));
      d.setAttribute("aria-valuenow", (t - r.t0).toFixed(2));
      d.setAttribute("aria-valuetext", `${(t - r.t0).toFixed(2)} s in`);
      cutControls(d, r, i);
    }
    box.append(d);
  };
  add(r.t0, 1, -1);
  list.forEach(([t, i], n) => add(t, n + 2, i));
}

// a time in the sound from a point on the waveform
function timeAt(x) {
  const r = reels[sel], b = $("wave").getBoundingClientRect(), dur = r.src.pcm.length / r.src.rate;
  return Math.min(dur, Math.max(0, (x - b.left) / b.width * dur));
}
function drag(el, move, end) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    el.focus({ preventScroll: true });
    const mv = (ev) => move(timeAt(ev.clientX)), up = () => {
      el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      end();
    };
    el.addEventListener("pointermove", mv); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  });
}

function cutControls(d, r, i) {
  const place = (t) => {                          // (the marker moved, not made again: it holds the pointer)
    const was = r.cuts[i], others = r.cuts.filter((c, k) => k !== i);   // (it stops beside its neighbours: no slice of no length)
    const lo = Math.max(r.t0, ...others.filter((c) => c <= was)), hi = Math.min(r.t1, ...others.filter((c) => c > was));
    r.cuts[i] = Math.min(hi - 0.005, Math.max(lo + 0.005, t));
    r.auto = false;
    d.style.left = (100 * r.cuts[i] * r.src.rate / r.src.pcm.length) + "%";
    drawWave(false);
  };
  const done = () => { r.cuts.sort((a, b) => a - b); restart(r); update(); };
  const remove = () => { r.cuts.splice(i, 1); r.auto = false; done(); };
  drag(d, place, done);
  d.addEventListener("dblclick", (e) => { e.stopPropagation(); remove(); });
  d.addEventListener("keydown", (e) => {
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      place(r.cuts[i] + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 0.1 : 0.01));
      restart(r); update();
      $("cuts").querySelector(`[data-i="${i}"]`)?.focus();
    }
  });
}

function trimControls() {
  let wait = 0;
  const done = () => {
    const r = reels[sel];
    if (!r.auto) r.cuts = r.cuts.filter((c) => c > r.t0 + 0.005 && c < r.t1 - 0.005);
    else if (r.trim0 !== undefined && (r.t0 !== r.trim0 || r.t1 !== r.trim1)) r.drop = [];   // (moved, so cut anew by silence: what was left out went with the old cuts)
    r.trim0 = r.t0; r.trim1 = r.t1;
    update();
    remake(r);
  };
  // a trim moved: the reel is not made until remake has its new samples (making counts up, so a remake begun before
  // this move is not taken either)
  const mark = (r) => { if (r.trim0 === undefined) { r.trim0 = r.t0; r.trim1 = r.t1; } };   // (where the trim was before it moved)
  const setL = (t) => { const r = reels[sel]; mark(r); r.making++; r.t0 = Math.max(0, Math.min(t, r.t1 - 0.02)); drawWave(); };
  const setR = (t) => { const r = reels[sel]; mark(r); r.making++; r.t1 = Math.min(r.src.pcm.length / r.src.rate, Math.max(t, r.t0 + 0.02)); drawWave(); };
  for (const [el, set, key] of [[$("trim-l"), setL, "t0"], [$("trim-r"), setR, "t1"]]) {
    drag(el, set, done);
    el.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      set(reels[sel][key] + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 0.1 : 0.01));
      clearTimeout(wait); wait = setTimeout(done, 400);
    });
  }
}

// a cut added at t: if it falls in a piece that is left out, both parts of that piece stay out
function addCut(r, t) {
  const p = pieces(r).find((x) => t > x.a && t < x.b);
  r.cuts.push(t); r.auto = false; r.cuts.sort((a, b) => a - b);
  if (p && p.out) r.drop = r.drop.filter((d) => d < p.a || d >= p.b).concat([(p.a + t) / 2, (t + p.b) / 2]);
}

function waveControls() {
  const w = $("wave");
  w.addEventListener("dblclick", (e) => {          // a cut where it was double-clicked
    const r = reels[sel], t = timeAt(e.clientX);
    if (!r || t <= r.t0 + 0.005 || t >= r.t1 - 0.005 || r.cuts.length >= MOST_SLICES - 1) return;
    addCut(r, t);
    restart(r); update();
  });
  w.addEventListener("pointerdown", (e) => {       // the slice under the pointer, heard while it is held
    const r = reels[sel];
    if (!r || !r.mu || e.button !== 0) return;
    const t = timeAt(e.clientX);
    if (t < r.t0 || t > r.t1) return;
    let i = 0;
    if (r.cutOut) {                                // (slices left out: the key is the kept piece's place among the kept)
      const ps = pieces(r), k = ps.findIndex((x) => t >= x.a && t < x.b);
      if (k < 0 || ps[k].out) return;
      i = Math.min(r.starts.length - 1, ps.slice(0, k).filter((x) => !x.out).length);
    } else {
      const at = Math.round((t - r.t0) * reelRate(r));
      while (i + 1 < r.starts.length && r.starts[i + 1] <= at) i++;
    }
    play(i);
    const up = () => { stop(i); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
    window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
  });
}

function editorControls() {
  let frame = 0;
  const later = (f) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(f); };
  const set = (k, v, how) => { const r = reels[sel]; if (!r) return; r[k] = v; if (made(r)) later(() => { how(r); update(); }); else update(); };
  $("name").addEventListener("input", () => {
    const el = $("name"), at = el.selectionStart, v = cleanName(el.value);
    if (v !== el.value) { el.value = v; el.setSelectionRange(Math.min(at, v.length), Math.min(at, v.length)); }
    reels[sel].name = v;
    if (made(reels[sel])) restart(reels[sel]);
    update();
  });
  $("name").addEventListener("blur", () => { reels[sel] && ($("name").value = reels[sel].name = reels[sel].name.trimEnd()); update(); });
  $("gain").addEventListener("input", (e) => set("gain", +e.target.value, derive));
  $("fadein").addEventListener("input", (e) => set("fadeIn", +e.target.value, derive));
  $("fadeout").addEventListener("input", (e) => set("fadeOut", +e.target.value, derive));
  $("normalise").addEventListener("change", (e) => set("normalise", e.target.checked, derive));
  for (const el of document.querySelectorAll("input[name=rate]")) el.addEventListener("change", () => set("rate", +el.value, derive));
  for (const el of document.querySelectorAll("input[name=depth]")) el.addEventListener("change", () => set("shift", +el.value, restart));
  $("cut-silence").addEventListener("click", () => { const r = reels[sel]; if (!r.film || r.making) return; r.auto = true; r.drop = []; r.cuts = silenceCuts(r); restart(r); update(); });
  $("keep-all").addEventListener("click", () => { const r = reels[sel]; if (!made(r) || !r.drop.length) return; r.drop = []; derive(r); update(); });
  $("keep-none").addEventListener("click", () => { const r = reels[sel]; if (!made(r)) return; r.drop = pieces(r).slice(1).map((p) => (p.a + p.b) / 2); derive(r); update(); });
  $("cut-clear").addEventListener("click", () => { const r = reels[sel]; r.cuts = []; r.drop = []; r.auto = false; if (made(r)) restart(r); update(); });
  $("cut-add").addEventListener("click", () => {    // a cut in the middle of the longest slice
    const r = reels[sel], ts = [r.t0, ...r.cuts.slice().sort((a, b) => a - b), r.t1];
    let at = 0;
    for (let i = 1; i + 1 < ts.length; i++) if (ts[i + 1] - ts[i] > ts[at + 1] - ts[at]) at = i;
    addCut(r, (ts[at] + ts[at + 1]) / 2);
    if (made(r)) restart(r);
    update();
  });
  $("oneshot").addEventListener("change", () => setting(TP_ONESHOT, $("oneshot").checked ? 127 : 0));
  $("reels").addEventListener("click", (e) => {
    const b = e.target.closest("button"), li = e.target.closest("li");
    if (!b || !li) return;
    const i = reels.findIndex((r) => String(r.id) === li.dataset.id), act = b.dataset.act;
    if (act === "pick") sel = i;
    else if (act === "up" || act === "down") {
      const j = act === "up" ? i - 1 : i + 1;
      [reels[i], reels[j]] = [reels[j], reels[i]];
      if (sel === i) sel = j; else if (sel === j) sel = i;
    } else if (act === "del") {
      reels.splice(i, 1);
      if (sel >= reels.length || sel > i) sel--;
      if (sel < 0 && reels.length) sel = 0;
    }
    update();
  });
  window.addEventListener("resize", () => later(drawWave));
}

// ---- hearing it --------------------------------------------------------------------------------------------------

// The preview: tape.wasm on this thread (for render() and to check each bank as TAPE reads it) and in an audio worklet
// (for the keys). The worklet starts on the first key, as browsers let sound start only from a person's action.
const pv = { bytes: null, ex: null, status: "loading", ctx: null, node: null, an: null, ready: null, held: new Map() };

async function loadPreview() {
  try {
    const res = await fetch("tape.wasm?v=0.7");
    if (!res.ok) throw new Error(String(res.status));
    pv.bytes = await res.arrayBuffer();
    const stub = new Proxy({}, { get: () => () => 0 });
    pv.ex = (await WebAssembly.instantiate(pv.bytes, { env: stub, wasi_snapshot_preview1: stub })).instance.exports;
    if (pv.ex._initialize) pv.ex._initialize();
    pv.status = "ready";
    $("pv-status").textContent = "";
  } catch (e) {
    pv.status = "missing";
    $("pv-status").textContent = "The preview cannot start: this copy of the page has no tape.wasm (tools/build_reels.sh makes it). " +
      "Everything else works, and the sizes are true.";
  }
  heard = undefined;
  update(false);
}

function intoMain(bytes) {                       // a bank into this thread's TAPE: the reels it found there (0: none, or too long)
  const ex = pv.ex, p = ex.pv_scratch(bytes.length);
  if (!p) return 0;
  new Uint8Array(ex.memory.buffer, p, bytes.length).set(bytes);
  return ex.pv_bank(p, bytes.length);
}

// the bank the preview plays, when it changes: checked by TAPE's own reading here, then handed to the worklet
function hear(bytes) {
  if (bytes === heard && bytes) return;          // (no bank: the reel is too long, and how much too long may have changed)
  heard = bytes;
  const was = faulty, r = reels[sel];
  faulty = false;
  if (!bytes) {
    if (r && r.mu && pv.status === "ready")
      $("pv-status").textContent = `Too long for the tape: this reel alone is ${(r.size / ROOM).toFixed(1)} times what the FM-1 holds, so it cannot be loaded as it is. ` +
        "The keys play it plainly, not as the FM-1 will, so you can choose what to keep: leave slices out or trim it under Shape it, or wear it more.";
    return;
  }
  if (pv.ex) {
    const want = reels.filter((x, i) => x.mu && (built || i === sel)).length, got = intoMain(bytes);
    $("pv-status").textContent = got === want ? "" : `TAPE would not read this bank (it found ${got} of ${want} reels): a fault in this page.`;
    faulty = !!built && got !== want;              // (then it is not offered to the FM-1 or the emulator)
  }
  if (faulty !== was) drawLoad();
  if (pv.node) pv.node.port.postMessage({ type: "bank", bytes: bytes.slice() });
}

function audio() {
  if (pv.ready) { pv.ctx.resume(); return pv.ready; }
  pv.ctx = new AudioContext({ latencyHint: "interactive" });
  pv.ready = (async () => {
    await pv.ctx.audioWorklet.addModule("worklet.js?v=0.7");
    pv.node = new AudioWorkletNode(pv.ctx, "reels-preview", { numberOfInputs: 0, outputChannelCount: [2] });
    pv.an = pv.ctx.createAnalyser();
    pv.an.fftSize = 1024;
    pv.node.connect(pv.an);
    pv.node.connect(pv.ctx.destination);
    pv.node.port.postMessage({ type: "load", wasm: pv.bytes.slice(0) });
    if (heard) pv.node.port.postMessage({ type: "bank", bytes: heard.slice() });
    pv.node.port.postMessage({ type: "set", what: TP_ONESHOT, v: $("oneshot").checked ? 127 : 0 });
  })();
  return pv.ready;
}
function setting(what, v) { if (pv.node) pv.node.port.postMessage({ type: "set", what, v }); }

// A reel too long for any bank cannot go through TAPE: its keys play its own samples (the mu-law it would be stored
// as, at its rate) through the browser, from the slice on while held, so what to keep can be chosen by ear.
const plain = { ctx: null, buf: null, of: null, on: new Map() };
function plainPlay(i) {
  const r = reels[sel];
  if (!r || !r.mu || r.making || i >= r.starts.length || plain.on.has(i)) return;
  plain.ctx ||= new AudioContext();
  plain.ctx.resume();
  if (plain.of !== r.mu) {
    plain.buf = plain.ctx.createBuffer(1, r.mu.length, reelRate(r));
    plain.buf.copyToChannel(linear(r.mu), 0);
    plain.of = r.mu;
  }
  const src = plain.ctx.createBufferSource(), rate = reelRate(r), from = r.starts[i] / rate;
  src.buffer = plain.buf;
  src.connect(plain.ctx.destination);
  src.onended = () => { if (plain.on.get(i) === src) { plain.on.delete(i); $("keys").children[i]?.classList.remove("on"); } };
  if ($("oneshot").checked) src.start(0, from, ((i + 1 < r.starts.length ? r.starts[i + 1] : r.mu.length) - r.starts[i]) / rate);
  else src.start(0, from);
  plain.on.set(i, src);
  $("keys").children[i]?.classList.add("on");
}
function plainStop(i) {
  const src = plain.on.get(i);
  if (!src || $("oneshot").checked) return;
  plain.on.delete(i);
  $("keys").children[i]?.classList.remove("on");
  try { src.stop(); } catch (e) { /* (already ended) */ }
}

function play(i) {
  const r = reels[sel];
  if (heard === null && pv.status === "ready") return plainPlay(i);
  if (!pv.bytes || !heard || !r || i >= r.starts.length || pv.held.has(i)) return;
  pv.held.set(i, sel);
  $("keys").children[i]?.classList.add("on");
  const reel = sel;
  audio().then(() => pv.node.port.postMessage({ type: "on", reel, note: FIRST_NOTE + i, vel: 127 }));
}
function stop(i) {
  plainStop(i);
  if (!pv.held.has(i)) return;
  pv.held.delete(i);
  $("keys").children[i]?.classList.remove("on");
  if (pv.ready) pv.ready.then(() => pv.node.port.postMessage({ type: "off", note: FIRST_NOTE + i }));
}

function drawKeys() {
  const r = reels[sel], k = $("keys");
  const ok = heard ? "tape" : heard === null && pv.status === "ready" && r.mu ? "plain" : "";
  if (k.children.length === r.starts.length && k.dataset.ok === ok) return;
  k.textContent = "";
  k.dataset.ok = ok;
  r.starts.forEach((s, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<b>${i + 1}</b><kbd>${KEYS[i]}</kbd>`;
    b.setAttribute("aria-label", `Slice ${i + 1} (key ${KEYS[i].toUpperCase()})`);
    b.disabled = !ok || !pv.bytes;
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); play(i); });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, () => stop(i));
    b.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); play(i); } });
    b.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") stop(i); });
    k.append(b);
  });
}

function keyControls() {
  const typing = (e) => e.target.closest && e.target.closest("input[type=text], input[type=search], input:not([type]), textarea");
  document.addEventListener("keydown", (e) => {
    const i = KEYS.indexOf(e.key.toLowerCase());
    if (i < 0 || e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing(e) || !reels[sel]) return;
    play(i);
  });
  document.addEventListener("keyup", (e) => { const i = KEYS.indexOf(e.key.toLowerCase()); if (i >= 0) stop(i); });
  window.addEventListener("blur", () => [...pv.held.keys(), ...plain.on.keys()].forEach(stop));
}

// the preview's samples, rendered here: TAPE given `bank`, reset, then note on slot `reel` (as tests/tape_bank.c
// renders its file: blocks of 256, the last one short, mono (b + d) / 2)
function render(frames, { reel = sel, note = FIRST_NOTE, vel = 127, bank = heard } = {}) {
  if (!pv.ex || !bank) return null;
  const ex = pv.ex, out = new Float32Array(frames), CH = 65536;
  intoMain(bank);
  ex.pv_reset();
  ex.pv_on(reel, note, vel);
  const p = ex.pv_scratch(4 * CH);
  if (!p) return null;
  for (let x = 0; x < frames; x += CH) {
    const n = Math.min(CH, frames - x);
    ex.pv_render(p, n);
    out.set(new Float32Array(ex.memory.buffer, p, n), x);
  }
  heard = undefined;                              // (this thread's TAPE holds `bank` now: the next update puts the page's back)
  update(false);
  return out;
}
function level() {
  if (!pv.an) return 0;
  const b = new Float32Array(pv.an.fftSize);
  pv.an.getFloatTimeDomainData(b);
  return Math.sqrt(b.reduce((a, v) => a + v * v, 0) / b.length);
}

// ---- bringing a sound --------------------------------------------------------------------------------------------

function say(alert, note = "") { $("alert").textContent = alert; $("note").textContent = note; }

// a sound's samples (mono) -> a new reel, chosen: its place. Throws Refused in words. o: its trim to start with
// (seconds of pcm), where it came from (an archive source)
async function addAudio(pcm, rate, name = "", o = {}) {
  if (reels.length >= MOST_REELS) throw new Refused("The tape holds eight reels. Take one off to bring another.");
  if (!(rate >= 3000) || !(pcm.length >= 0.01 * rate)) throw new Refused(`${name || "That sound"} is too short to hear.`);
  if (rate > KEEP_RATE) { pcm = await resample(pcm, rate, KEEP_RATE); rate = KEEP_RATE; }
  if (pcm.length > KEEP * rate) pcm = pcm.slice(0, KEEP * rate);
  const dur = pcm.length / rate, from = {};
  if (o.t0 >= 0 && o.t1 <= dur && o.t1 - o.t0 >= 0.02) { from.t0 = o.t0; from.t1 = o.t1; }
  const source = cleanSource(o.source);
  if (source) from.source = source;
  const r = newReel({ pcm: Float32Array.from(pcm), rate }, cleanName(name.replace(/\.[^.]*$/, "").replace(/[_.-]+/g, " ")).trim() || "REEL " + (reels.length + 1), from);
  reels.push(r);
  sel = reels.length - 1;
  update();
  await remake(r);
  return reels.indexOf(r);
}

async function bring(file) {
  say("", `Reading ${file.name}…`);
  try {
    if (arc.dropped && arc.it && arc.dropped.id === arc.it.id && arc.dropped.name === file.name) { say(""); return await arcTake(file); }
    const d = await decodeFile(file);
    await addAudio(d.pcm, d.rate, file.name);
    say("", d.kept < d.seconds - 0.05 ? `Kept the first ${KEEP} s of ${file.name} (${clock(d.seconds)} long): the whole tape holds about a minute at its most worn. Trim it to the part you want.` : "");
  } catch (e) {
    say(e instanceof Refused ? e.message : `${file.name} could not be taken: ${e.message}`);
  }
}

async function bringAll(files) { for (const f of files) await bring(f); }

const rec = { on: null };
async function record() {
  if (rec.on) return stopRecording();
  if (reels.length >= MOST_REELS) return say("The tape holds eight reels. Take one off to bring another.");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return say("This browser does not record here (a page needs https or this computer's own address to use the microphone).");
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
  catch (e) { return say("The microphone was not allowed, or there is none."); }
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule("worklet.js?v=0.7");
  const node = new AudioWorkletNode(ctx, "reels-rec"), mute = ctx.createGain();
  mute.gain.value = 0;
  ctx.createMediaStreamSource(stream).connect(node).connect(mute).connect(ctx.destination);
  const parts = [];
  let n = 0;
  rec.on = { ctx, stream, parts, rate: ctx.sampleRate };
  node.port.onmessage = (e) => {
    parts.push(e.data); n += e.data.length;
    $("rec-time").textContent = `${(n / ctx.sampleRate).toFixed(1)} s of ${KEEP}`;
    if (n >= KEEP * ctx.sampleRate) stopRecording();
  };
  $("rec").setAttribute("aria-pressed", "true"); $("rec").textContent = "Stop";
  say("", "Recording…");
}
async function stopRecording() {
  const r = rec.on;
  if (!r) return;
  rec.on = null;
  r.stream.getTracks().forEach((t) => t.stop());
  await r.ctx.close();
  $("rec").setAttribute("aria-pressed", "false"); $("rec").textContent = "Record"; $("rec-time").textContent = "";
  const pcm = new Float32Array(r.parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of r.parts) { pcm.set(p, at); at += p.length; }
  try { say(""); await addAudio(pcm, r.rate, "VOICE " + (reels.length + 1)); }
  catch (e) { say(e instanceof Refused ? e.message : "The recording could not be taken: " + e.message); }
}

function bringControls() {
  $("file").addEventListener("change", (e) => { bringAll([...e.target.files]); e.target.value = ""; });
  $("rec").addEventListener("click", record);
  let depth = 0;
  window.addEventListener("dragenter", (e) => { e.preventDefault(); depth++; $("drop").classList.add("over"); });
  window.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; $("drop").classList.remove("over"); } });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault(); depth = 0; $("drop").classList.remove("over");
    bringAll([...(e.dataTransfer?.files || [])]);
  });
}

// ---- keeping it --------------------------------------------------------------------------------------------------

let saveTimer = 0, saved = true, restoring = true;
function changed() {
  if (restoring) return;
  saved = false;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await saveLibrary(reels, sel); saved = true; }
    catch (e) { say(`The reels could not be kept in this browser (${e.message}). Save them to a file.`); }
  }, 600);
}

// a library (store.js) in place of the reels here: what had to be put right, or left out, said in words
function take(lib, from) {
  const fixed = [], left = lib.left.slice();
  reels = [];
  for (const k of lib.reels) {
    if (reels.length >= MOST_REELS) { left.push(String(k.name || "a reel")); continue; }
    reels.push(fromKept(k, fixed));
  }
  const s = Number.isInteger(lib.selected) ? lib.selected : 0;
  sel = reels.length ? Math.min(Math.max(0, s), reels.length - 1) : -1;
  update();
  reels.forEach(remake);
  const short = (n) => (n.length > 24 ? n.slice(0, 23) + "…" : n);
  const named = left.length > 3 ? `${left.length} reels (${left.slice(0, 3).map(short).join(", ")} and ${left.length - 3} more)` : left.map(short).join(", ");
  say(left.length ? `Left out of ${from}: ${named}. A sound that could not be used, or more than eight reels.` : "",
      fixed.length ? `Put right from ${from}: ${fixed.join("; ")}.` : "");
}

function keepControls() {
  $("save-file").addEventListener("click", () => {
    if (!reels.length) return say("There are no reels to save yet.");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(toFile(reels, sel));
    a.download = "bloom.bloomreels";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  $("open-file").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const lib = await fromFile(f);
      if (reels.length && !confirm(`Open ${f.name}? Its ${lib.reels.length} reels take the place of the ${reels.length} here.`)) return;
      take(lib, f.name);
      if (!$("alert").textContent && !$("note").textContent) say("", `Opened ${f.name}.`);
    } catch (e) { say(e.message); }
  });
  $("clear-store").addEventListener("click", async () => {
    try { await clearLibrary(); $("clear-store").hidden = true; restoring = false; say("", "Cleared. New reels are kept from now on."); if (reels.length) changed(); }
    catch (e) { say(`It could not be cleared (${e.message}).`); }
  });
}

// ---- the FM-1 and the emulator -----------------------------------------------------------------------------------

// target: where Read and Clear go (the FM-1, or the emulator once the reels went there); found: the port of the BLOOM
// that answered last; asked: the person was told, this visit, what a load does there (each place its own: the
// emulator's warning is not the FM-1's); waiting: a load that waits for them; sending: a load under way
const lk = { busy: false, target: hasMidi() ? "fm1" : "emu", found: null, asked: { fm1: false, emu: false }, links: {}, waiting: null, sending: false };
const THE = { fm1: "the FM-1", emu: "the emulator" }, ONTO = { fm1: "onto the FM-1", emu: "into the emulator" };
const linkTo = (where) => (lk.links[where] ||= link(where));
const reelWord = (n) => `${n} reel${n === 1 ? "" : "s"}`;
const cap = (s) => s[0].toUpperCase() + s.slice(1);

function drawLink() {
  const fm1 = lk.target === "fm1";
  $("read").textContent = fm1 ? "Read from the FM-1" : "Read from the emulator";
  $("clear-fm1").textContent = fm1 ? "Clear the FM-1's reels" : "Clear the emulator's reels";
  $("read").disabled = $("clear-fm1").disabled = lk.busy || (fm1 && !hasMidi());
  $("link-other").hidden = !hasMidi();
  $("link-other").disabled = lk.busy;
  $("link-other").textContent = fm1 ? "Use the emulator for these instead" : "Use the FM-1 for these instead";
  $("link-why").textContent = hasMidi() ? "" : "This browser cannot reach an FM-1 over USB: Chrome and Edge can. The emulator and Save to a file work here.";
}
function linkSay(status, alert = "") { $("link-status").textContent = status; $("link-alert").textContent = alert; }
function progress(at, n) { const p = $("link-progress"); p.hidden = false; p.value = n ? at / n : 0; }

// one thing at a time on the link, the buttons off meanwhile: what it says when done, or a LinkError's words
async function linkRun(fn) {
  if (lk.busy) return;
  lk.busy = true; lk.waiting = null; $("link-ask").hidden = true; linkSay(""); drawLoad();
  try { const said = await fn(); if (typeof said === "string") linkSay(said); }
  catch (e) { linkSay("", e instanceof LinkError ? e.message : `Something went wrong on the way (${e.message}). Try again.`); }
  finally { lk.busy = false; $("link-progress").hidden = true; drawLoad(); }
  if (lk.waiting) { $("link-ask").hidden = false; $("link-go").focus(); }
}

// the room an FM-1 has: the meter's and the bank's from now on (W3 only when it is exactly what W3 gives; never
// more than the windows this page knows)
function adoptRoom(room) {
  const w3 = room === bankRoom(true), r = Math.min(room, bankRoom(w3));
  if (r === ROOM && w3 === W3) return;
  ROOM = r; W3 = w3;
  update(false);
}

// BLOOM there, its room taken: {name, room, size}; null when nothing answers
async function reach(where) {
  linkSay(`Looking for ${THE[where]}…`);
  const f = await linkTo(where).find();
  if (f) { lk.found = f.name; lk.target = where; adoptRoom(f.room); }
  return f;
}

// Load (onto the FM-1) or Try in the emulator: found first (the meter takes its room), told what a load does the
// first time this visit, then sent. With no emulator running one is opened in a new tab, and waited for
// the emulator's tab, when this page opened it: "Go to the emulator" brings it forward (its address with an empty
// "#" is the same document, so the tab is shown, not loaded again). One the person opened is not this page's to find.
let emuTab = null;
// (a new "#n" each time: a browser brings the tab forward only when its address changes. After this page is loaded
// again it no longer holds the tab, but the browser still finds it by its name; an emulator the person opened
// themselves has no name, so a new tab opens, which has the same reels once switched on: they are kept in the browser)
function goEmu() {
  const w = window.open("../emu/#" + Date.now().toString(36), "bloom-emu");
  if (w) { emuTab = w; w.focus(); }
}

function loadTo(where) {
  if (lk.busy || !window.reelsPage.bank()) return;
  let opened = null;
  if (where === "emu" && !emuHere()) {
    opened = emuTab = window.open("../emu/", "bloom-emu");  // (now, while the click lets a page open one)
    if (!opened) return linkSay("", "Open the emulator in another tab of this site (Emulator, at the top), switch it on, then press Try in the emulator again.");
  }
  linkRun(async () => {
    let f = await reach(where);
    for (const t0 = Date.now(); !f && opened && Date.now() - t0 < 120000;) {
      linkSay("The emulator opened in a new tab. Switch it on there: the reels go in as soon as it is on.");
      await new Promise((ok) => setTimeout(ok, 1000));
      if (emuHere()) f = await reach(where);
    }
    if (!f) throw linkTo(where).missing();
    const bytes = window.reelsPage.bank(), n = reels.length;
    if (!bytes) throw new LinkError("big", `${cap(THE[where])} holds ${fmt(ROOM)} bytes of reels, and these take more: wear them more, trim them, or take one off.`);
    // the emulator is not an FM-1: nothing there to lose, and the person is in its tab by now (switching it on), not
    // here to press a second button. The FM-1 is asked about once.
    if (where === "emu" || lk.asked[where]) return send(where, bytes, n);
    $("link-ask-text").textContent = `${cap(THE[where])} answered, with room for ${fmt(ROOM)} bytes of reels. While these ${reelWord(n)} load, ` +
      `${THE[where]} goes quiet and its keys do nothing for a moment, and the reels on it now are replaced by these. ` +
      `If the load is cut off partway, it is left with none of your reels: load again.` +
      (where === "fm1" ? ` Reels use flash where M-VAVE's own firmware keeps its presets and settings: if you ever go back to it, presets you made there may be gone.` : "");
    lk.waiting = where;
    return "";
  });
}
async function send(where, bytes, n) {
  lk.asked[where] = true;
  linkSay(`Loading ${reelWord(n)} ${ONTO[where]}… It stays quiet until they are in.`);
  progress(0, bytes.length);
  lk.sending = true;
  try { await linkTo(where).load(bytes, progress); } finally { lk.sending = false; }
  if (where === "emu") $("go-emu").hidden = false;
  return `Loaded ${reelWord(n)} ${ONTO[where]}. To play ${n > 1 ? "them" : "it"}: turn PRESET up past 80. The next sound is 81 ${nameOf(reels[0], 0)}` +
         `${n > 2 ? `, and the rest follow, to ${80 + n}` : n > 1 ? `; your reels are 81 and 82` : ""}.` +
         (where === "emu" ? " Go to the emulator shows it." : "");
}

// Read: the bank there, checked as TAPE checks it, its reels in place of the library's (asked first)
function readBack() {
  const where = lk.target, the = THE[where];
  linkRun(async () => {
    const f = await reach(where);
    if (!f) throw linkTo(where).missing();
    if (!f.size) return `${cap(the)} has no reels of yours on it.`;
    linkSay(`Reading the reels from ${the}…`);
    const bytes = await linkTo(where).read(progress);
    let slots;
    try { slots = checkBank(bytes, W3).filter(Boolean); }
    catch (e) { throw new LinkError("damaged", `The reels on ${the} are damaged, so nothing was taken from them. Load your reels onto it again.`); }
    if (!slots.length) return `${cap(the)} has no reels of yours on it.`;
    if (reels.length && !confirm(`Put the ${reelWord(slots.length)} from ${the} in place of the ${reelWord(reels.length)} here? Save these to a file first to keep them.`))
      return "Nothing changed.";
    reels = slots.map(fromBank);
    sel = 0;
    update();
    reels.forEach(remake);
    return `Read ${reelWord(slots.length)} from ${the}. Their sound is ${the}'s copy, worn as it is there; the sound they were made from is not on it.`;
  });
}

function clearThere() {
  const where = lk.target, the = THE[where];
  if (lk.busy || !confirm(`Clear the reels on ${the}? Sounds 81 to 88 are gone from it until reels are loaded again. The reels here stay.`)) return;
  linkRun(async () => {
    if (!(await reach(where))) throw linkTo(where).missing();
    linkSay(`Clearing the reels on ${the}…`);
    await linkTo(where).clear();
    return `Cleared: ${the} has no reels of yours now.`;
  });
}

function linkControls() {
  $("load").addEventListener("click", () => loadTo("fm1"));
  $("try-emu").addEventListener("click", () => loadTo("emu"));
  $("go-emu").addEventListener("click", goEmu);
  $("link-go").addEventListener("click", () => {
    const where = lk.waiting, bytes = window.reelsPage.bank();
    $("link-ask").hidden = true;
    lk.waiting = null;
    if (!where) return;
    if (!bytes) return linkSay("", "A reel is still being made, so nothing was sent. Press Load again once it is ready.");
    linkRun(() => send(where, bytes, reels.length));
  });
  window.addEventListener("beforeunload", (e) => {   // (leaving mid-load leaves the FM-1 with no reels of yours)
    if (lk.sending) { e.preventDefault(); e.returnValue = ""; }
  });
  $("link-cancel").addEventListener("click", () => { lk.waiting = null; $("link-ask").hidden = true; linkSay("Nothing was sent."); });
  $("read").addEventListener("click", readBack);
  $("clear-fm1").addEventListener("click", clearThere);
  $("link-other").addEventListener("click", () => { lk.target = lk.target === "fm1" ? "emu" : "fm1"; linkSay(""); drawLink(); });
}

// ---- the archive -------------------------------------------------------------------------------------------------

// the search (its words, page, and whether it is all of archive.org's; searchCtl: the one under way, dropped when
// another starts), the item open (v counts openings, so an answer for one opened before is dropped), its
// transcript's cues and the passage chosen in them ([first, last]), its sound once in ({pcm, rate, duration, from}:
// mono, held while the item is open, so a second passage needs no second fetch, and let go when it is left), a fetch
// under way (its AbortController), the file the person was sent to fetch by hand ({id, name}: that item's, while it
// is open; a file of that name dropped on the page is taken as its sound), and load: counts each fetch or file taken,
// so only the last one started may say anything or hold its sound
const arc = { words: "", wide: false, page: 1, searchCtl: null, v: 0, it: null, cues: [], pick: null, sound: null, ctl: null, dropped: null, load: 0 };
const ARC_RATE = 16000, AROUND = 5, PAD = 0.3;   // the sound decoded at; seconds kept either side of a passage; around its words
// The most sound the page decodes at once: 30 minutes. Decoding holds the browser's whole decode (two channels, as
// most films have) and then its mono copy: at 16 kHz that is 230 MB at its peak and 115 MB held, which a tab can be
// expected to have; two hours would be four times that. The Prelinger films are mostly ten to twenty minutes.
const MOST_SECONDS = 30 * 60;
// A sound whose length is not known first (none in the item's details, or a file brought by hand that is not a WAV)
// is decoded whole only up to 30 MB of its bytes: a limit on what the page will try, not a promise that it manages
// (30 MB of MP3 at 128 kbit/s is half an hour; at a low bit rate it is hours, which the check after decoding refuses).
// window.reelsArchiveCaps.decode is a test's smaller one.
const DECODE_MOST = 30e6;
const decodeMost = () => { const c = globalThis.reelsArchiveCaps; return c && c.decode > 0 ? c.decode : DECODE_MOST; };
const mb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const hms = (t) => (t >= 3600 ? `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}` : clock(t));
const isFilm = (name) => !/\.(mp3|ogg|oga|opus|flac|wav)$/i.test(name);
const sourceOf = (it) => ({ id: it.id, title: it.title + (it.year ? ` (${it.year})` : ""), licence: it.licence, url: it.url });

function arcSay(status, alert = "") { $("arc-status").textContent = alert || status; $("arc-status").classList.toggle("bad", !!alert); }
// the item's own lines: what is happening, and what went wrong (with the way to fetch it by hand)
function itemSay(status, alert = "", hand = null) {
  $("arc-said").textContent = status;
  $("arc-alert").textContent = alert;
  if (hand) $("arc-alert").append(" ", hand);
}
// the way round, for the item open: its page, what to do there, and a button to choose the file from here (on a phone
// the place to drop a file is far up the page). how: "drop" (fetch it by hand) or "cut" (too big or too long: a piece).
// It also arms arc.dropped, so a file of the item's own name dropped anywhere on the page is taken as its sound;
// arcLeave (the item left, another opened) and arcTake (the file taken) clear it.
function byHand(it, how) {
  if (it === arc.it && it.media) arc.dropped = { id: it.id, name: it.media.name.split("/").pop() };
  return handWords(it, how);
}
function handWords(it, how) {
  const s = document.createElement("span"), a = document.createElement("a"), pick = document.createElement("label"), input = document.createElement("input");
  a.href = it.url; a.textContent = "its page on archive.org"; a.target = "_blank"; a.rel = "noopener noreferrer";
  pick.className = "btn hand"; pick.append("Choose the file", input);
  input.type = "file"; input.accept = "audio/*,video/*,.mp3,.ogg,.oga,.ogv,.mp4,.flac,.wav,.opus";
  input.addEventListener("change", () => { const f = input.files[0]; input.value = ""; if (f) arcTake(f); });
  if (how === "cut") s.append("Open ", a, ", download it, cut the part you want with another program (under 30 minutes), then choose that file here. ", pick);
  else s.append("Open ", a, ", download it, then drop the file here. If this browser still cannot read it, make it a WAV or MP3 with another program first. ", pick);
  return s;
}

async function arcSearch(more) {
  if (!more) {
    const words = $("arc-words").value.trim();
    if (!words) return arcSay("Type a word or two to look for.");
    Object.assign(arc, { words, wide: $("arc-wide").checked, page: 1 });
    $("arc-results").textContent = "";
  }
  if (arc.searchCtl) arc.searchCtl.abort();      // (a search under way: this one is wanted now)
  const ctl = arc.searchCtl = new AbortController();
  arcBack();
  $("arc-more").hidden = true;
  arcSay(`Looking in ${arc.wide ? "all of archive.org" : "the Prelinger Archives"}…`);
  try {
    const found = await archive.search(arc.words, arc.page + (more ? 1 : 0), arc.wide, ctl.signal);
    if (arc.searchCtl !== ctl) return;
    if (more) arc.page++;
    for (const x of found) $("arc-results").append(resultRow(x));
    const n = $("arc-results").children.length;
    arcSay(n ? `${n === found.total || !found.more ? n : `${n} of ${found.total}`} item${n > 1 ? "s" : ""} marked public domain. Open one to hear what it has.`
             : `Nothing marked public domain has “${arc.words}” in its title or description${arc.wide ? "" : " in the Prelinger Archives: try other words, or all of archive.org"}.`);
    $("arc-more").hidden = !found.more;
  } catch (e) {
    if (arc.searchCtl === ctl) arcSay("", `${e.message} Try again in a moment.`);
  } finally { if (arc.searchCtl === ctl) arc.searchCtl = null; }
}
function resultRow(x) {
  const li = document.createElement("li"), b = document.createElement("button"), t = document.createElement("span"), m = document.createElement("span");
  b.type = "button"; b.className = "result";
  t.className = "title"; t.textContent = x.title;
  m.className = "what"; m.textContent = [x.year, archive.licenceWord(x.licence)].filter(Boolean).join(" · ");
  b.append(t, m);
  if (x.near) {                                  // (where it has the words, when the title does not show it)
    const n = document.createElement("span"), w = document.createElement("mark");
    n.className = "near"; w.textContent = x.near.word;
    n.append(`${x.near.label}: ${x.near.before}`, w, x.near.after);
    b.append(n);
  }
  b.addEventListener("click", () => arcOpen(x.id));
  li.append(b);
  return li;
}

function arcLeave() {                            // the item open left: a fetch of it stopped, its sound let go
  arcStop();
  arc.v++;
  Object.assign(arc, { it: null, cues: [], pick: null, sound: null, dropped: null });
}
function arcBack() {                             // to the results
  arcLeave();
  $("arc-item").hidden = true; $("arc-list").hidden = false;
}

async function arcOpen(id) {
  arcLeave();
  const v = arc.v;
  $("arc-list").hidden = true; $("arc-item").hidden = false;
  $("arc-title").textContent = "…"; $("arc-meta").textContent = ""; $("arc-find").value = ""; $("arc-from").value = "0:00";
  itemSay("Reading its details…");
  drawItem();
  try { arc.it = await archive.item(id); }
  catch (e) { if (v === arc.v) { $("arc-title").textContent = id; itemSay("", e.message); } return; }
  if (v !== arc.v) return;
  itemSay(arc.it.transcript ? "Reading its words…" : "");
  drawItem();
  $("arc-title").focus({ preventScroll: true });
  if (!arc.it.transcript) return;
  try { const cues = await archive.transcript(id, arc.it.transcript); if (v === arc.v) { arc.cues = cues; itemSay(""); } }
  catch (e) { if (v === arc.v) itemSay("", `Its words could not be read (${e.message}) Fetch its sound and trim it by ear.`); }
  if (v !== arc.v) return;
  drawItem();
}

function drawItem() {
  const it = arc.it;
  if (it) {
    $("arc-title").textContent = it.title;
    const a = document.createElement("a");
    a.href = it.url; a.textContent = "its page on archive.org"; a.target = "_blank"; a.rel = "noopener noreferrer";
    $("arc-meta").textContent = [it.year, archive.licenceWord(it.licence)].filter(Boolean).join(" · ") + " · ";
    $("arc-meta").append(a);
  }
  drawSound(); drawCues(); drawMake();
}

// whether the item's sound can be fetched from here: not over TOO_BIG, nor longer than the page decodes
const fetchable = (f) => !!f && !(f.size > archive.TOO_BIG) && !(f.length > MOST_SECONDS) && (f.length > 0 || !(f.size > decodeMost()));

function drawSound() {
  const it = arc.it, f = it && it.media, btn = $("arc-fetch"), warn = $("arc-warn");
  warn.textContent = ""; btn.hidden = true;
  $("arc-stop").hidden = !arc.ctl;
  if (arc.ctl) return;                           // (the fetch says how far it is)
  $("arc-progress").hidden = true;
  if (!it) { $("arc-media").textContent = ""; return; }
  if (arc.sound) { $("arc-media").textContent = `Its sound is in: ${hms(arc.sound.duration)} of it, from ${arc.sound.from}.`; return; }
  if (!f) { $("arc-media").textContent = "This item has no sound file to fetch."; return; }
  const size = f.size == null ? "its size not given" : mb(f.size);
  $("arc-media").textContent = `Its sound: ${f.name}${f.format ? ` (${f.format})` : ""}, ${size}${f.length ? `, ${hms(f.length)} long` : ""}.`;
  if (f.size > archive.TOO_BIG) {
    warn.append(`That is too big to fetch or to open on this page: archive.org sends a file whole, and this page takes ${mb(archive.TOO_BIG)} at most. `, byHand(it, "cut"));
    return;
  }
  if (f.length > MOST_SECONDS) {
    warn.append(`That is longer than this page opens: 30 minutes at most, so the sound fits in the browser's memory. `, byHand(it, "cut"));
    return;
  }
  if (!(f.length > 0) && f.size > decodeMost()) {
    warn.append(`Its length is not given, and without it this page will not try to open a file this big whole: ${mb(decodeMost())} at most then (a limit on what it tries, not a promise it manages). `, byHand(it, "cut"));
    return;
  }
  if (!(f.size <= archive.WARN_BIG)) {
    warn.textContent = `${f.size ? `At ${size}` : "With no size given"}, it takes a while to come: archive.org sends a file whole, and this page keeps only the passage you choose.`;
    btn.textContent = `Fetch it anyway (${size})`;
  } else btn.textContent = `Fetch the sound (${size})`;
  btn.hidden = false;
}

// bytes of the item's sound -> its sound, held: decoded at ARC_RATE, made mono (the decode let go), refused in words
// if longer than MOST_SECONDS (a file of unknown length, or one fetched by hand)
async function arcSound(buf, name) {
  const ab = await decodeWhole(buf, ARC_RATE, name);
  if (ab.duration > MOST_SECONDS + 1) throw new Refused(`${name} is ${hms(ab.duration)} long, longer than this page opens (30 minutes).`);
  return { pcm: mono(ab), rate: ab.sampleRate, duration: ab.duration, from: name };
}

async function arcFetch() {
  const it = arc.it, f = it && it.media;
  if (!fetchable(f) || arc.ctl || arc.sound) return;
  const ctl = arc.ctl = new AbortController(), bar = $("arc-progress"), n = ++arc.load, mine = () => arc.it === it && arc.load === n;
  itemSay("");
  drawSound();
  $("arc-media").textContent = `Asking archive.org for ${f.name}${f.size ? ` (${mb(f.size)})` : ""}…`;
  bar.hidden = false; bar.value = 0;
  $("arc-stop").focus();
  try {
    const buf = await archive.media(it.id, f, (got, of) => {
      $("arc-media").textContent = `Fetching ${f.name}: ${mb(got)}${of ? ` of ${mb(of)}` : ""}…`;
      bar.value = of ? got / of : 0;
    }, ctl.signal, f.length > 0 ? Infinity : decodeMost());
    if (!mine()) return;
    $("arc-media").textContent = `Reading ${f.name}…`;
    $("arc-stop").hidden = true;
    const sound = await arcSound(buf, f.name.split("/").pop());
    if (!mine()) return;
    arc.sound = sound;
  } catch (e) {
    if (!mine()) return;
    if (e.why === "stopped") itemSay("Stopped: nothing of it was kept.");
    else if (e.why === "big") itemSay("", `${e.message} `, byHand(it, "cut"));
    else itemSay("", e instanceof Refused ? `${e.message.replace(/\.$/, "")}${isFilm(f.name) ? " (some browsers cannot read a film's sound)" : ""}.` : e.message, byHand(it, "drop"));
  } finally {
    if (arc.ctl === ctl) arc.ctl = null;
    if (mine()) arcDrawn();
  }
}
function arcStop() { if (arc.ctl) { arc.ctl.abort(); arc.ctl = null; } }
function arcDrawn() {                            // after the sound came, or did not: drawn, and the next step focused
  drawSound(); drawCues(); drawMake();
  if (arc.sound) (arc.pick || !arc.cues.length ? $("arc-make") : $("arc-find")).focus();
  else if (!$("arc-fetch").hidden) $("arc-fetch").focus();
}

// a file the person fetched by hand (or cut from the item), chosen in the item or dropped by its name. Opened whole
// only if its length can be known to be in bounds first (a WAV's header), or it is no bigger than decodeMost(). If it
// can be the item's own file (as long as the item says its file is, within 2 s or 2 %; with no length given, at least
// as long as the words run), it is the item's sound, as if fetched: the passage chosen by its words becomes the reel.
// Otherwise (a piece cut from it, another file) the words cannot be lined up with it: it becomes a reel as it is,
// named from the item's title, trimmed by ear, its source the item (the person said that is where it came from).
async function arcTake(file) {
  const it = arc.it, v = arc.v, n = ++arc.load, mine = () => arc.v === v && arc.load === n;
  if (!it) return;
  arcStop();
  drawSound();                                   // (a fetch it stopped: its "Fetching…" and its Stop drawn away)
  const cut = `Cut the part you want with another program first.`;
  if (file.size > archive.TOO_BIG) return itemSay("", `${file.name} is too big to open here (${mb(file.size)}; ${mb(archive.TOO_BIG)} at most). ${cut}`);
  const wav = await wavSeconds(file);
  if (!mine()) return;
  if (wav > MOST_SECONDS) return itemSay("", `${file.name} is ${hms(wav)} long, longer than this page opens (30 minutes). ${cut}`);
  if (wav === null && file.size > decodeMost())
    return itemSay("", `${file.name} is ${mb(file.size)}: without knowing its length first, this page will not try to open more than ${mb(decodeMost())} of a file whole (a limit on what it tries, not a promise it manages). ${cut}`);
  itemSay(`Reading ${file.name}…`);
  drawSound();
  try {
    const sound = await arcSound(await file.arrayBuffer(), file.name);
    if (!mine()) return;
    arc.dropped = null;
    const len = it.media && it.media.length, last = arc.cues.length ? arc.cues[arc.cues.length - 1].t1 : 0;
    const own = len > 0 ? Math.abs(sound.duration - len) <= Math.max(2, 0.02 * len) : sound.duration >= last;
    if (arc.cues.length && !own) {
      const fit = it.title.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean)
        .reduce((n, w) => (n.length + (n ? 1 : 0) + w.length <= 10 ? (n ? n + " " + w : w) : n), "");
      const i = await addAudio(sound.pcm, sound.rate, fit || it.id, { source: sourceOf(it) });
      if (!mine()) return;
      itemSay(`${file.name} is not the item's whole sound (${hms(sound.duration)}${len ? ` of ${hms(len)}` : ""}), so its words cannot be lined up with it. ` +
        `It is ${nameOf(reels[i], i)}, sound ${81 + i}, as it is: trim it by ear under Shape it. Its source is kept.`);
    } else {
      arc.sound = sound;
      itemSay(`The sound is in, from ${file.name}: ${arc.cues.length ? "choose a passage in its words" : "say where to start"} and make a reel of it.`);
    }
  } catch (e) {
    if (!mine()) return;
    itemSay("", e instanceof Refused ? e.message : `${file.name} could not be taken: ${e.message}`);
  }
  arcDrawn();
}

// the transcript's passages that have the words looked for (200 shown at most), each a button: a click chooses it,
// a shift-click takes the ones between it and the one chosen
function drawCues() {
  const ol = $("arc-cues"), q = $("arc-find").value.trim().toLowerCase(), has = arc.cues.length > 0;
  $("arc-words-box").hidden = !has;
  $("arc-from-box").hidden = has || !arc.it || !(arc.sound || fetchable(arc.it.media));
  const had = document.activeElement && ol.contains(document.activeElement) ? document.activeElement.dataset.i : null;
  ol.textContent = "";
  if (!has) return;
  let n = 0;
  arc.cues.forEach((c, i) => {
    if (q && !c.text.toLowerCase().includes(q)) return;
    if (++n > 200) return;
    const li = document.createElement("li"), b = document.createElement("button"), t = document.createElement("span"), w = document.createElement("span");
    b.type = "button"; b.className = "cue"; b.dataset.i = i;
    b.setAttribute("aria-pressed", String(!!arc.pick && i >= arc.pick[0] && i <= arc.pick[1]));
    t.className = "at num"; t.textContent = clock(c.t0);
    w.textContent = c.text;
    b.append(t, w);
    b.addEventListener("click", (e) => choose(i, e.shiftKey));
    li.append(b);
    ol.append(li);
  });
  $("arc-cues-note").textContent = q ? (n ? `${n} passage${n > 1 ? "s" : ""} with “${q}”${n > 200 ? ": the first 200 shown" : ""}.` : `No passage has “${q}”.`)
    : `${arc.cues.length} passages, as archive.org's machine heard them. Choose one; shift-click another to take the ones between.`;
  if (had !== null) ol.querySelector(`[data-i="${had}"]`)?.focus();
}
function choose(i, wide) {
  const p = arc.pick;
  arc.pick = wide && p ? [Math.min(p[0], i), Math.max(p[1], i)] : p && p[0] === i && p[1] === i ? null : [i, i];
  drawCues(); drawMake();
}

// the passage chosen, in seconds of the sound: the cues' and a little around their words, or with no transcript up to
// KEEP seconds from the time given
function passage() {
  const dur = arc.sound ? arc.sound.duration : Infinity;
  if (arc.pick) {
    const a = arc.cues[arc.pick[0]], b = arc.cues[arc.pick[1]];
    const t0 = Math.max(0, a.t0 - PAD);
    return { t0, t1: Math.min(dur, b.t1 + PAD, t0 + KEEP), words: arc.cues.slice(arc.pick[0], arc.pick[1] + 1).map((c) => c.text).join(" ") };
  }
  if (arc.cues.length) return null;
  const m = $("arc-from").value.trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const t0 = (+m[1] || 0) * 60 + +m[2];
  return { t0, t1: Math.min(dur, t0 + KEEP), words: "" };
}
function drawMake() {
  const it = arc.it, p = passage(), b = $("arc-make");
  $("arc-make-row").hidden = !it || !(arc.sound || fetchable(it.media));
  b.disabled = !arc.sound || !p || p.t1 - p.t0 < 0.05;
  b.textContent = p && p.t1 > p.t0 ? `Make a reel of ${clock(p.t0)} to ${clock(Math.ceil(p.t1))}` : "Make a reel of it";
  $("arc-make-why").textContent = !it ? "" : !arc.sound ? (arc.cues.length && !p ? "Choose a passage, and fetch its sound." : "Fetch its sound first.")
    : !p ? (arc.cues.length ? "Choose a passage in its words." : "Say where to start, as minutes:seconds.")
    : p.t1 - p.t0 < 0.05 ? `That is past its end (${clock(arc.sound.duration)}).` : "";
}

// a reel of the passage: the passage and AROUND seconds either side kept (KEEP at most: a film's whole sound is not
// kept in the browser), trimmed to the passage, its source recorded
async function arcMake() {
  const it = arc.it, snd = arc.sound, p = passage();
  if (!it || !snd || !p || p.t1 - p.t0 < 0.05) return;
  let a = Math.max(0, p.t0 - AROUND), b = Math.min(snd.duration, p.t1 + AROUND);
  if (b - a > KEEP) { a = Math.max(0, p.t0 - (KEEP - (p.t1 - p.t0)) / 2); b = Math.min(snd.duration, a + KEEP); }
  const from = Math.floor(a * snd.rate), pcm = snd.pcm.slice(from, Math.ceil(b * snd.rate)), len = pcm.length / snd.rate;
  a = from / snd.rate;
  const fit = (s) => s.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean)
    .reduce((n, w) => (n.length + (n ? 1 : 0) + w.length <= 10 ? (n ? n + " " + w : w) : n), "");
  const name = fit(p.words) || fit(it.title) || it.id.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  try {
    const i = await addAudio(pcm, snd.rate, name, { t0: p.t0 - a, t1: Math.min(len, p.t1 - a), source: sourceOf(it) });
    itemSay(`Made ${nameOf(reels[i], i)}, sound ${81 + i}: trimmed to the passage, with a few seconds either side to move its ends into.`);
  } catch (e) { itemSay("", e instanceof Refused ? e.message : `The reel could not be made (${e.message}).`); }
}

// the sources of the reels on the tape, each once, and as credits in plain text
function sources() {
  const seen = new Map();
  for (const r of reels) if (r.source && !seen.has(r.source.id)) seen.set(r.source.id, r.source);
  return [...seen.values()];
}
function credits() {
  const s = sources();
  return s.length ? ["Sounds from the Internet Archive (archive.org):",
    ...s.map((x) => `${x.title}. ${archive.licenceWord(x.licence)} (${x.licence}). ${x.url}`)].join("\n") + "\n" : "";
}
function drawSources() {
  const s = sources(), ul = $("source-list"), key = JSON.stringify(s);
  $("sources").hidden = !s.length;
  if (ul.dataset.key === key) return;
  ul.dataset.key = key; ul.textContent = "";
  $("credits-said").textContent = ""; $("credits-text").hidden = true;
  for (const x of s) {
    const li = document.createElement("li"), a = document.createElement("a");
    a.href = x.url; a.textContent = x.title; a.target = "_blank"; a.rel = "noopener noreferrer";
    li.append(a, ` · ${archive.licenceWord(x.licence)}`);
    ul.append(li);
  }
}

function archiveControls() {
  $("arc-form").addEventListener("submit", (e) => { e.preventDefault(); arcSearch(false); });
  $("arc-more").addEventListener("click", () => arcSearch(true));
  $("arc-back").addEventListener("click", () => { arcBack(); $("arc-results").querySelector("button")?.focus(); });
  $("arc-fetch").addEventListener("click", arcFetch);
  $("arc-stop").addEventListener("click", arcStop);
  $("arc-find").addEventListener("input", drawCues);
  $("arc-from").addEventListener("input", drawMake);
  $("arc-make").addEventListener("click", arcMake);
  $("copy-credits").addEventListener("click", async () => {
    const t = credits(), box = $("credits-text");
    try { await navigator.clipboard.writeText(t); box.hidden = true; $("credits-said").textContent = "Copied, as plain text: paste it where you credit them."; }
    catch (e) { box.value = t; box.hidden = false; box.select(); $("credits-said").textContent = "This browser would not copy it: it is selected in the box, to copy from there."; }
  });
}

// ---- the start ---------------------------------------------------------------------------------------------------

window.reelsPage = {
  addAudio,
  bank: () => (allMade() && built && !faulty ? built.slice() : null),
  state: () => ({
    reels: reels.map((r, i) => ({ name: nameOf(r, i), rate: r.rate, shift: r.shift, bits: BITS[r.shift], seconds: seconds(r),
                                  samples: r.mu ? r.mu.length : 0, slices: r.starts.slice(), bytes: r.size, ready: made(r),
                                  t0: r.t0, t1: r.t1, cuts: r.cuts.slice(), drop: r.drop.slice(), length: r.src.pcm.length / r.src.rate, source: r.source })),
    selected: sel, used, room: ROOM, over, ready: reels.every(made), saved, preview: pv.status, plain: plain.on.size,
    link: { busy: lk.busy, target: lk.target, found: lk.found }, sources: sources(), archive: { held: arc.sound ? arc.sound.duration : 0, from: arc.sound ? arc.sound.from : null } }),
  render, level, credits,
};

bringControls(); editorControls(); trimControls(); waveControls(); keyControls(); keepControls(); linkControls(); archiveControls();
update(false);
loadPreview();
try {
  const lib = await loadLibrary();
  if (lib && (lib.reels.length || lib.left.length)) take(lib, "what this browser kept");
  restoring = false;
} catch (e) {
  if (e.unreadable) {                            // (kept as it is until the person clears it: nothing written over it)
    say("What this browser kept of your reels cannot be read. Clear it to keep new ones here; a reels file you saved still opens.");
    $("clear-store").hidden = false;
  } else {
    restoring = false;
    say("", "This browser keeps nothing between visits here: save your reels to a file.");
  }
}
