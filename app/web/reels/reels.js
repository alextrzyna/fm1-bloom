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
// For the tests and the later parts (the archive): window.reelsPage = {addAudio(float32, sampleRate, name) -> the
// reel's place, bank() -> the bank's bytes (null when there is nothing, or it does not fit, or a reel is still being
// made), state(), render(frames, {reel, note, vel, bank}) -> the preview's samples at 44,117.6 Hz, level() -> how loud
// the preview sounds now}.
import { buildBank, reelSize, mulaw, linear, autoSlices, bankRoom, checkBank } from "./bank.js";
import { decodeFile, resample, atFilmRate, toReelRate, shape, peaks, Refused, FILM_RATE, KEEP, KEEP_RATE } from "./audio.js";
import { loadLibrary, saveLibrary, clearLibrary, toFile, fromFile } from "./store.js";
import { link, LinkError, emuHere, hasMidi } from "./link.js";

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

// ---- a reel ------------------------------------------------------------------------------------------------------

// a reel of a sound (src: {pcm, rate}); o: settings to start from, checked already (fromKept), of these only
function newReel(src, name, o = {}) {
  const r = { t0: 0, t1: src.pcm.length / src.rate, gain: 0, normalise: true, fadeIn: 3, fadeOut: 20, rate: 1, shift: 0, cuts: [], auto: true };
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
  const cuts = Array.isArray(k.cuts) ? k.cuts : [];
  o.cuts = [...new Set(cuts.filter((c) => num(c) && c > o.t0 + 0.005 && c < o.t1 - 0.005))].sort((a, b) => a - b).slice(0, MOST_SLICES - 1);
  if (!Array.isArray(k.cuts) || o.cuts.length !== cuts.length) { if (!said.includes("its cuts")) said.push("its cuts"); }
  const r = newReel(k.src, name, o);
  if (said.length) fixed.push(`${nameOf(r, reels.length)} (${said.join(", ")})`);
  return r;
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

// the silence rule (bank.js autoSlices, tools/reels.py's) at the films' rate: at the slower rates it finds too few
function silenceCuts(r) {
  if (r.film.length < 0.01 * FILM_RATE) return [];
  return autoSlices(r.film, FILM_RATE, MOST_SLICES).slice(1).map((c) => r.t0 + c / FILM_RATE);
}

// rate, gain, normalise or fades changed: the reel's samples, its mu-law, its starts, its size. A reel read from the
// FM-1 has its bytes from there as long as nothing that makes them again has changed (or has been put back)
function derive(r) {
  if (r.making) return;                          // (remake derives it when its new samples come)
  if (r.asRead && soundKey(r) === r.asRead.key) r.mu = r.asRead.mu;
  else r.mu = mulaw(shape(toReelRate(r.film, r.rate), reelRate(r), r));
  restart(r);
}
const soundKey = (r) => JSON.stringify([r.t0, r.t1, r.gain, r.normalise, r.fadeIn, r.fadeOut, r.rate]);

// a reel of the bank read back (bank.js checkBank's slot): its sound is its mu-law decoded, at its own rate, with
// nothing done to it; its cuts are its starts
function fromBank(k) {
  const rate = FILM_RATE / k.rate, pcm = linear(k.mulaw);
  const r = newReel({ pcm, rate }, cleanName(k.name).trim(), { t0: 0, t1: pcm.length / rate, gain: 0, normalise: false, fadeIn: 0,
    fadeOut: 0, rate: k.rate, shift: k.shift, cuts: k.slices.slice(1).map((s) => s / rate), auto: false });
  r.asRead = { mu: k.mulaw, key: soundKey(r) };
  return r;
}
function restart(r) {                            // the cuts as the bank's starts: rising, inside the reel, 16 at most
  if (r.making) return;                          // (not the new trim's starts on the old trim's samples: remake does it)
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
  reels.forEach((r, i) => {
    const li = document.createElement("li"), name = nameOf(r, i);
    li.dataset.id = r.id;
    li.setAttribute("aria-current", String(i === sel));
    li.innerHTML = `<span class="slot" title="REEL ${6 + i} on the FM-1">${6 + i}</span>
      <button type="button" class="pick" data-act="pick"><span class="name"><i class="sw ${i % 2 ? "b" : "a"}"></i></span><span class="what num"></span><span class="what num"></span></button>
      <span class="acts"><button type="button" data-act="up">↑</button><button type="button" data-act="down">↓</button><button type="button" data-act="del">×</button></span>`;
    li.querySelector(".name").append(name);
    const [w1, w2] = li.querySelectorAll(".what");
    w1.textContent = r.mu ? `${secs(seconds(r))} · ${fmt(r.size)} bytes` : "making…";
    w2.textContent = r.mu ? `${RATE_WORD[r.rate]} · ${BITS[r.shift]} bits` : "";
    li.querySelector(".pick").setAttribute("aria-label", `${name}, REEL ${6 + i}: ${w1.textContent}, ${w2.textContent}`);
    const [up, down, del] = li.querySelectorAll(".acts button");
    up.setAttribute("aria-label", `Move ${name} up`); up.disabled = i === 0;
    down.setAttribute("aria-label", `Move ${name} down`); down.disabled = i === reels.length - 1;
    del.setAttribute("aria-label", `Take ${name} off the tape`);
    ol.append(li);
  });
  if (had) ol.querySelector(`li[data-id="${had[0]}"] [data-act="${had[1]}"]`)?.focus();
}

function drawLoad() {
  const why = $("load-why"), none = over > 0 || !allMade();
  $("load").disabled = none || lk.busy || !hasMidi();
  $("try-emu").disabled = none || lk.busy;
  if (!reels.length) why.textContent = "Bring a sound first.";
  else if (over) why.textContent = `Over the end of the tape by ${fmt(over)} bytes: it loads once it fits.`;
  else if (!allMade()) why.textContent = "A reel is still being made…";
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
  $("slice-count").textContent = `${r.starts.length} slice${r.starts.length > 1 ? "s" : ""} of ${MOST_SLICES} at most`;
  $("cut-add").disabled = r.cuts.length >= MOST_SLICES - 1;
  if (r.mu) {
    const s = seconds(r), bps = r.size / s;
    $("size").innerHTML = `<strong>${fmt(r.size)} bytes</strong> for ${secs(s)}: ${Math.round(100 * r.size / (ROOM - HEAD))} % of the tape. ` +
      `At this wear the whole tape would hold ${secs((ROOM - HEAD) / bps)}.`;
  } else $("size").textContent = "";
  drawWave();
  drawKeys();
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
    r.cuts[i] = Math.min(r.t1 - 0.005, Math.max(r.t0 + 0.005, t));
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
    update();
    remake(r);
  };
  // a trim moved: the reel is not made until remake has its new samples (making counts up, so a remake begun before
  // this move is not taken either)
  const setL = (t) => { const r = reels[sel]; r.making++; r.t0 = Math.max(0, Math.min(t, r.t1 - 0.02)); drawWave(); };
  const setR = (t) => { const r = reels[sel]; r.making++; r.t1 = Math.min(r.src.pcm.length / r.src.rate, Math.max(t, r.t0 + 0.02)); drawWave(); };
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

function waveControls() {
  const w = $("wave");
  w.addEventListener("dblclick", (e) => {          // a cut where it was double-clicked
    const r = reels[sel], t = timeAt(e.clientX);
    if (!r || t <= r.t0 + 0.005 || t >= r.t1 - 0.005 || r.cuts.length >= MOST_SLICES - 1) return;
    r.cuts.push(t); r.auto = false; r.cuts.sort((a, b) => a - b);
    restart(r); update();
  });
  w.addEventListener("pointerdown", (e) => {       // the slice under the pointer, heard while it is held
    const r = reels[sel];
    if (!r || !r.mu || e.button !== 0) return;
    const t = timeAt(e.clientX);
    if (t < r.t0 || t > r.t1) return;
    const at = Math.round((t - r.t0) * reelRate(r));
    let i = 0;
    while (i + 1 < r.starts.length && r.starts[i + 1] <= at) i++;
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
  $("cut-silence").addEventListener("click", () => { const r = reels[sel]; if (!r.film || r.making) return; r.auto = true; r.cuts = silenceCuts(r); restart(r); update(); });
  $("cut-clear").addEventListener("click", () => { const r = reels[sel]; r.cuts = []; r.auto = false; if (made(r)) restart(r); update(); });
  $("cut-add").addEventListener("click", () => {    // a cut in the middle of the longest slice
    const r = reels[sel], ts = [r.t0, ...r.cuts.slice().sort((a, b) => a - b), r.t1];
    let at = 0;
    for (let i = 1; i + 1 < ts.length; i++) if (ts[i + 1] - ts[i] > ts[at + 1] - ts[at]) at = i;
    r.cuts.push((ts[at] + ts[at + 1]) / 2); r.auto = false; r.cuts.sort((a, b) => a - b);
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
    const res = await fetch("tape.wasm");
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
  if (bytes === heard) return;
  heard = bytes;
  const r = reels[sel];
  if (!bytes) {
    if (r && r.mu && pv.status === "ready") $("pv-status").textContent = "This reel alone is longer than the whole tape: wear it more, or trim it, to hear it.";
    return;
  }
  if (pv.ex) {
    const want = reels.filter((x, i) => x.mu && (built || i === sel)).length, got = intoMain(bytes);
    $("pv-status").textContent = got === want ? "" : `TAPE would not read this bank (it found ${got} of ${want} reels): a fault in this page.`;
  }
  if (pv.node) pv.node.port.postMessage({ type: "bank", bytes: bytes.slice() });
}

function audio() {
  if (pv.ready) { pv.ctx.resume(); return pv.ready; }
  pv.ctx = new AudioContext({ latencyHint: "interactive" });
  pv.ready = (async () => {
    await pv.ctx.audioWorklet.addModule("worklet.js");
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

function play(i) {
  const r = reels[sel];
  if (!pv.bytes || !heard || !r || i >= r.starts.length || pv.held.has(i)) return;
  pv.held.set(i, sel);
  $("keys").children[i]?.classList.add("on");
  const reel = sel;
  audio().then(() => pv.node.port.postMessage({ type: "on", reel, note: FIRST_NOTE + i, vel: 127 }));
}
function stop(i) {
  if (!pv.held.has(i)) return;
  pv.held.delete(i);
  $("keys").children[i]?.classList.remove("on");
  if (pv.ready) pv.ready.then(() => pv.node.port.postMessage({ type: "off", note: FIRST_NOTE + i }));
}

function drawKeys() {
  const r = reels[sel], k = $("keys");
  if (k.children.length === r.starts.length && k.dataset.ok === String(!!heard)) return;
  k.textContent = "";
  k.dataset.ok = String(!!heard);
  r.starts.forEach((s, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<b>${i + 1}</b><kbd>${KEYS[i]}</kbd>`;
    b.setAttribute("aria-label", `Slice ${i + 1} (key ${KEYS[i].toUpperCase()})`);
    b.disabled = !heard || !pv.bytes;
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); play(i); });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, () => stop(i));
    b.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); play(i); } });
    b.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") stop(i); });
    k.append(b);
  });
}

function keyControls() {
  const typing = (e) => e.target.closest && e.target.closest("input[type=text], input:not([type]), textarea");
  document.addEventListener("keydown", (e) => {
    const i = KEYS.indexOf(e.key.toLowerCase());
    if (i < 0 || e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing(e) || !reels[sel]) return;
    play(i);
  });
  document.addEventListener("keyup", (e) => { const i = KEYS.indexOf(e.key.toLowerCase()); if (i >= 0) stop(i); });
  window.addEventListener("blur", () => [...pv.held.keys()].forEach(stop));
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

// a sound's samples (mono) -> a new reel, chosen: its place. Throws Refused in words.
async function addAudio(pcm, rate, name = "") {
  if (reels.length >= MOST_REELS) throw new Refused("The tape holds eight reels. Take one off to bring another.");
  if (!(rate >= 3000) || !(pcm.length >= 0.01 * rate)) throw new Refused(`${name || "That sound"} is too short to hear.`);
  if (rate > KEEP_RATE) { pcm = await resample(pcm, rate, KEEP_RATE); rate = KEEP_RATE; }
  if (pcm.length > KEEP * rate) pcm = pcm.slice(0, KEEP * rate);
  const r = newReel({ pcm: Float32Array.from(pcm), rate }, cleanName(name.replace(/\.[^.]*$/, "").replace(/[_.-]+/g, " ")).trim() || "REEL " + (reels.length + 1));
  reels.push(r);
  sel = reels.length - 1;
  update();
  await remake(r);
  return reels.indexOf(r);
}

async function bring(file) {
  say("", `Reading ${file.name}…`);
  try {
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
  await ctx.audioWorklet.addModule("worklet.js");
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
function loadTo(where) {
  if (lk.busy || !window.reelsPage.bank()) return;
  let opened = null;
  if (where === "emu" && !emuHere()) {
    opened = window.open("../emu/", "bloom-emu");  // (now, while the click lets a page open one)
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
    if (lk.asked[where]) return send(where, bytes, n);
    $("link-ask-text").textContent = `${cap(THE[where])} answered, with room for ${fmt(ROOM)} bytes of reels. While these ${reelWord(n)} load, ` +
      `${THE[where]} goes quiet and its keys do nothing for a moment, and the reels on it now are replaced by these.`;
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
  return `Loaded ${reelWord(n)} ${ONTO[where]}: REEL ${n > 1 ? `6 to ${5 + n}` : "6"} on its tape track.`;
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
  if (lk.busy || !confirm(`Clear the reels on ${the}? REEL 6 to 13 are silent there until reels are loaded again. The reels here stay.`)) return;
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

// ---- the start ---------------------------------------------------------------------------------------------------

window.reelsPage = {
  addAudio,
  bank: () => (allMade() && built ? built.slice() : null),
  state: () => ({
    reels: reels.map((r, i) => ({ name: nameOf(r, i), rate: r.rate, shift: r.shift, bits: BITS[r.shift], seconds: seconds(r),
                                  samples: r.mu ? r.mu.length : 0, slices: r.starts.slice(), bytes: r.size, ready: made(r),
                                  t0: r.t0, t1: r.t1, cuts: r.cuts.slice() })),
    selected: sel, used, room: ROOM, over, ready: reels.every(made), saved, preview: pv.status,
    link: { busy: lk.busy, target: lk.target, found: lk.found } }),
  render, level,
};

bringControls(); editorControls(); trimControls(); waveControls(); keyControls(); keepControls(); linkControls();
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
