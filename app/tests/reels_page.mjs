// SPDX-License-Identifier: MPL-2.0
// The Reels page (web/reels/) driven as a person would (Playwright): a sound brought, sliced by silence, a cut dragged,
// its wear changed, the tape over its end, the preview against the host's render of the same bank, the library kept
// across a reload, sounds too long, too fine or not sound at all, the microphone (a fake one, only with REELS_MIC=1:
// the computer may ask for the microphone even so), loading: onto an FM-1 that is simulated here behind a fake Web
// MIDI, and into the firmware's emulator in a second tab; the archive (archive.org stood in for by routes: nothing
// here reaches the network); and screenshots.
//   sh tests/reels_page.sh PLAYWRIGHT_DIR SHOTS_DIR   (serves web/reels/, the emulator, the companion's client and the
//   fonts, and runs this), or by hand:
//   node reels_page.mjs http://127.0.0.1:PORT/reels/ SHOTS_DIR BANK F32 WORK
// BANK, F32: build/host/bank_f0.bank and build/host/tape_bank_render.f32 (tests/run_tests.sh makes them); WORK: a
// folder for the sound files it makes (one is 38 MB). The emulator is at ../emu/ beside the page.
// Never a real FM-1: every page here gets a navigator.requestMIDIAccess of the test's own before it loads (one that
// refuses, one with no ports, or the simulated FM-1, fakeFm1 below), or none at all.
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const [URL, SHOTS, BANK, F32, WORK] = process.argv.slice(2);
const EMU = new globalThis.URL("../emu/", URL).href;
mkdirSync(SHOTS, { recursive: true }); mkdirSync(WORK, { recursive: true });
let fails = 0;
const check = (ok, what, detail = "") => { if (!ok) fails++; console.log((ok ? "ok   " : "FAIL ") + what + (detail ? "  (" + detail + ")" : "")); };

// a 16-bit WAV of f(t, channel) in -1..1
function wav(name, rate, chans, seconds, f) {
  const n = Math.round(rate * seconds), b = Buffer.alloc(44 + n * chans * 2);
  b.write("RIFF", 0); b.writeUInt32LE(b.length - 8, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(chans, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * chans * 2, 28);
  b.writeUInt16LE(chans * 2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * chans * 2, 40);
  if (f) for (let i = 0; i < n; i++) for (let c = 0; c < chans; c++) b.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, f(i / rate, c)))), 44 + 2 * (i * chans + c));
  const path = `${WORK}/${name}`;
  writeFileSync(path, b);
  return path;
}
let seed = 1;
const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff - 1);
const ramp = (t, a, b) => (t < a || t > b ? 0 : Math.min(1, (t - a) / 0.005, (b - t) / 0.005));
// three bursts of a tone and noise, 0.35 s each, with 0.35 s of silence between
const bursts = (t) => [0.2, 0.9, 1.6].reduce((s, a) => s + ramp(t, a, a + 0.35) * (0.5 * Math.sin(2 * Math.PI * 330 * t) + 0.2 * noise()), 0);
const three = wav("three.wav", 44100, 1, 2.2, bursts);
const long30 = wav("thirty.wav", 44100, 1, 30, (t) => (t % 2 < 1.6 ? 0.6 * noise() * Math.sin(2 * Math.PI * 0.7 * t) : 0));
const silent40 = wav("silent40.wav", 8000, 1, 40 * 60, null);
const hifi = wav("hifi.wav", 96000, 2, 2, (t, c) => 0.4 * Math.sin(2 * Math.PI * (c ? 440 : 660) * t) * ramp(t, 0.1, 1.9));

// ---------------------------------------------------------------- Web MIDI as the test has it
// The page's Web MIDI, put in before any of its scripts: midi "refuse" (the browser said no), "none" (no Web MIDI, as
// Firefox or Safari may be), "empty" (allowed, no ports), or "fm1" (a simulated BLOOM FM-1, fakeFm1). Runs in the page.
function fakeMidi({ midi, room, ms, twins = false }) {
  if (ms) window.reelsLinkMs = ms;               // (link.js: a shorter wait for an answer, so a pulled cable takes less time)
  if (midi === "none") { delete Navigator.prototype.requestMIDIAccess; return; }
  const set = (f) => Object.defineProperty(Navigator.prototype, "requestMIDIAccess", { configurable: true, writable: true, value: f });
  if (midi === "refuse") return set(() => Promise.reject(new DOMException("not in this test", "SecurityError")));
  const access = { inputs: new Map(), outputs: new Map(), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} };
  set(() => { window.fm1Asked = (window.fm1Asked || 0) + 1; return Promise.resolve(access); });
  if (midi !== "fm1") return;
  const pack7 = (d) => { const o = []; let a = 0, n = 0; for (const b of d) { a |= b << n; n += 8; while (n >= 7) { o.push(a & 127); a >>= 7; n -= 7; } } if (n) o.push(a & 127); return o; };
  const unpack7 = (s) => { const o = []; let a = 0, n = 0; for (const b of s) { a |= (b & 127) << n; n += 7; while (n >= 8) { o.push(a & 255); a >>= 8; n -= 8; } } return Uint8Array.from(o); };
  const frame = (cmd, body) => { let s = 0; for (const b of body) s += b; const n = body.length; return Uint8Array.from([0xf0, ...pack7([0, 0x59, cmd, n & 255, n >> 8 & 255, n >> 16 & 255, ...body, ~s & 255]), 0xf7]); };
  const T = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = (b) => { let c = ~0 >>> 0; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const p32 = (v) => [v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24 & 255], u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
  const text = (s) => [...s].map((c) => c.charCodeAt(0)).concat(0);
  // a BLOOM FM-1 as the companion's files see it (docs/COMPANION.md 0x60, 0x61; app.c's file 0): one file, "reels".
  // Its dev is what the test reads and changes:
  //   busy (the sequencer plays), refuse (the bank refused at commit), slowMs (every answer that late), beginMs (a
  //   begin's answer that much later still: the erase), limit (a begin above it refused with 4, whatever the list says)
  //   dropAfter (that many data frames, then nothing heard: the cable pulled; the load ends lapseMs later, as the
  //   FM-1's does after five seconds, but the platform's write stays open to be resumed), dropAtCommit (the same at
  //   the commit, unheard), deaf (nothing heard)
  //   endAfter (that many data frames, then the write ends on the device: switched off and on, a delete from another
  //   tab; frames after it are answered 7 with next 0), endAlways (every data frame finds the write ended)
  //   loseCommit (one commit done, its answer lost); unheardCommit (that many commit frames never heard); lapseAfter
  //   (ms after which a load has ended, as the FM-1's five seconds: counted from the answer of a begin that starts
  //   anew, and from bytes written; a frame sent again whose bytes are written already does not restart them, as in
  //   companion.c and app.c. Five thirds of the page's wait, as 5 s is of its 3 s); dataSix (every data frame refused
  //   with 6); deafBegin, deafDelete (begins, deletes never heard); loseBegin (that many begins done, their answers
  //   lost); loseDelete (one delete done, its answer lost); unheardData (that many data frames never heard); loseData
  //   ("mid" or "last": that frame's answer lost loseTimes times, the frame written the first time); readStatus (every
  //   read and sum answered so); deafSum (sums never heard); claims (the size it says its file has)
  //   counted: begins, beginFrames (every begin heard, sent again or not), fresh (begins that started anew), resumed
  //   (begins that found the same write still open), deletes, statuses
  function device(name, tag) {
    const dev = { room, bank: new Uint8Array(0), busy: false, refuse: false, dropAfter: -1, dropAtCommit: false, lapseMs: 100, deaf: false,
      slowMs: 0, beginMs: 0, limit: Infinity, endAfter: -1, endAlways: false, loseCommit: false, readStatus: 0, claims: null,
      unheardCommit: 0, lapseAfter: ms ? ms * 5 / 3 : Infinity, last: 0, dataSix: false, deafBegin: false,
      loseBegin: 0, loseDelete: false, deafDelete: false, unheardData: 0, loseData: "", loseTimes: 0, deafSum: false,
      loading: false, frames: 0, begins: 0, beginFrames: 0, fresh: 0, resumed: 0, deletes: 0, statuses: [] };
    const heard = new Set();
    const input = { id: "fake-in" + tag, name, type: "input", state: "connected", connection: "open", onmidimessage: null,
      open: () => Promise.resolve(input), close: () => Promise.resolve(input),
      addEventListener: (t, f) => t === "midimessage" && heard.add(f), removeEventListener: (t, f) => heard.delete(f) };
    const answer = (cmd, body, late = 0) => setTimeout(() => { const e = { data: frame(cmd, body) }; input.onmidimessage?.(e); for (const f of [...heard]) f(e); }, dev.slowMs + late);
    const cw = { on: false, size: 0, crc: 0, next: 0 };
    const lapse = () => { dev.deaf = true; setTimeout(() => { dev.loading = false; }, dev.lapseMs); };
    let buf = null;
    function take(msg) {
      if (dev.deaf || msg[0] !== 0xf0 || msg[msg.length - 1] !== 0xf7) return;
      const u = unpack7(msg.subarray(1, msg.length - 1));
      if (u.length < 7 || u[0] !== 0 || u[1] !== 0x59) return;
      const cmd = u[2], b = u.subarray(6, 6 + (u[3] | u[4] << 8 | u[5] << 16));
      if (cmd === 0x60)
        return answer(0x60, [3, ...p32(0x23), 0, 1, 0, 2, 1, 0, 0, 0, ...text("FM-1_256600"), ...text("BLOOM"), ...text("0.7"), 0,
          0, 0, 0, 0, 0, 0, 0, 2, 0x61, 1, 0x62, 0]);
      if (cmd !== 0x61) return;
      const op = b[0], i = b[1] | b[2] << 8;
      const st = (s, ...rest) => { dev.statuses.push(op + ":" + s); answer(0x61, [op, s, i & 255, i >> 8, ...rest], op === 3 ? dev.beginMs : 0); };
      if (i !== 0) return st(2, ...(op === 0 ? [1, 0] : []));
      const size = dev.claims ?? dev.bank.length;
      if (op === 0) return st(0, 1, 0, 4, 7, ...p32(size), ...p32(dev.room), ...text("reels"));
      if (op === 1) {
        if (dev.readStatus) return st(dev.readStatus);
        const off = u32(b, 3);
        if (off > dev.bank.length) return st(4);
        const n = Math.min(b[7] | b[8] << 8, 256, dev.bank.length - off);
        return st(0, ...p32(off), ...dev.bank.subarray(off, off + n));
      }
      if (op === 2 && dev.deafSum) return;
      if (op === 2) return dev.readStatus ? st(dev.readStatus) : st(0, ...p32(size), ...p32(crc32(dev.bank)));
      if (dev.loading && Date.now() - dev.last > dev.lapseAfter) { dev.loading = false; dev.bank = new Uint8Array(0); }   // (its five seconds)
      if ((op === 3 && dev.deafBegin) || (op === 6 && dev.deafDelete)) return;
      if (op === 4 && dev.unheardData > 0) { dev.unheardData--; dev.statuses.push("4:unheard"); return; }
      if (op === 3) {
        dev.beginFrames++;
        const size = u32(b, 3), crc = u32(b, 7);
        if (size > dev.room || size > dev.limit) return st(4);
        if (dev.busy) return st(1);
        dev.begins++;
        if (!(cw.on && cw.size === size && cw.crc === crc)) {      // (the same again: it resumes where it stands)
          Object.assign(cw, { on: true, size, crc, next: 0 });
          buf = new Uint8Array(size); dev.bank = new Uint8Array(0); dev.loading = true; dev.frames = 0; dev.fresh++;
          dev.last = Date.now() + dev.slowMs + dev.beginMs;         // (its five seconds count from that begin's answer)
        } else dev.resumed++;
        if (dev.loseBegin > 0) { dev.loseBegin--; dev.statuses.push("3:lost"); return; }
        return st(0, ...p32(cw.next));
      }
      if (op === 4) {
        const off = u32(b, 3), d = b.subarray(7);
        if (cw.on && (dev.endAlways || (dev.endAfter >= 0 && dev.frames >= dev.endAfter))) {   // the write ends on the device
          dev.endAfter = -1; cw.on = false; dev.loading = false; dev.bank = new Uint8Array(0);
        }
        if (!cw.on || off > cw.next) return st(7, ...p32(cw.on ? cw.next : 0));
        if (dev.dropAfter >= 0 && ++dev.frames > dev.dropAfter) { dev.dropAfter = -1; return lapse(); }
        if (dev.dropAfter < 0) dev.frames++;
        if (d.length > cw.size - off) return st(4, ...p32(cw.next));
        if (dev.dataSix) { cw.on = false; return st(6, ...p32(0)); }
        const skip = cw.next - off;
        if (d.length > skip) {
          if (dev.busy) return st(1, ...p32(cw.next));
          if (!dev.loading) { cw.on = false; return st(6, ...p32(0)); }   // (the FM-1 ended that load: nothing to write it to)
          buf.set(d.subarray(skip), cw.next); cw.next += d.length - skip;
          dev.last = Date.now();                                    // (only bytes written restart its five seconds)
        }
        const which = off + d.length === cw.size ? "last" : off === 5 * 512 ? "mid" : "";
        if (which && which === dev.loseData && dev.loseTimes > 0) { dev.loseTimes--; dev.statuses.push("4:lost"); return; }
        return st(0, ...p32(cw.next));
      }
      if (op === 5) {
        if (dev.dropAtCommit) { dev.dropAtCommit = false; return lapse(); }
        if (dev.unheardCommit > 0) { dev.unheardCommit--; dev.statuses.push("5:unheard"); return; }
        if (!cw.on || cw.next !== cw.size) return st(7);
        if (dev.busy) return st(1);
        cw.on = false;
        const s = crc32(buf) !== cw.crc ? 5 : dev.refuse || !dev.loading ? 6 : 0;   // (a load the FM-1 ended has nothing to commit)
        dev.loading = false;
        dev.bank = s ? new Uint8Array(0) : buf;
        if (dev.loseCommit) { dev.loseCommit = false; dev.statuses.push("5:lost"); return; }
        return st(s, ...p32(cw.size), ...p32(cw.crc));
      }
      if (op === 6) {
        if (dev.busy) return st(1);
        cw.on = false; dev.loading = false; dev.bank = new Uint8Array(0); dev.deletes++;
        if (dev.loseDelete) { dev.loseDelete = false; dev.statuses.push("6:lost"); return; }
        return st(0);
      }
      return st(9);
    }
    const output = { id: "fake-out" + tag, name, type: "output", state: "connected", connection: "open",
      open: () => Promise.resolve(output), close: () => Promise.resolve(output), send: (d) => take(Uint8Array.from(d)) };
    access.inputs.set(input.id, input);
    access.outputs.set(output.id, output);
    return dev;
  }
  window.fm1 = device("BLOOM FM-1", "");
  if (twins) window.fm1b = device("BLOOM FM-1 B", "-b");
}

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
async function open(width = 1280, height = 1000, midi = { midi: "refuse" }, before = null) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript(fakeMidi, midi);
  // nothing here reaches the network: a request to anywhere but this computer is answered 404 here (the emulator asks
  // the published site for its screen reader's words, and would speak differently once a release has them)
  await ctx.route((u) => u.hostname !== "127.0.0.1", (route) => route.fulfill({ status: 404, body: "" }));
  if (before) await before(ctx);                 // (routes, before the page asks for anything: they come first)
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text() + (m.location()?.url ? " @ " + m.location().url : "")); });
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().endsWith("favicon.ico")) errors.push(r.status() + " " + r.url()); });
  await page.goto(URL);
  await page.waitForFunction(() => window.reelsPage && window.reelsPage.state().preview !== "loading", null, { timeout: 10000 });
  return { ctx, page, errors };
}
const state = (page) => page.evaluate(() => window.reelsPage.state());
const settle = (page, n, ms = 20000) => page.waitForFunction((n) => { const s = window.reelsPage.state(); return s.reels.length === n && s.ready; }, n, { timeout: ms });
const fmt = (n) => n.toLocaleString("en-US");
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);

// ---------------------------------------------------------------- one person's session
{
  const { page, errors, ctx } = await open();
  check(errors.length === 0, "the page starts with no errors", errors.join(" | "));
  check((await state(page)).preview === "ready", "the preview (tape.wasm) is ready");
  check((await page.textContent("#meter-text")).includes(fmt(155432)), "the empty tape says its room, 155,432 bytes");

  await page.setInputFiles("#file", three);
  await settle(page, 1);
  let s = await state(page);
  check(s.reels[0].slices.length === 3, "three bursts with gaps: 3 slices by silence", JSON.stringify(s.reels[0].slices));
  check(s.reels[0].name === "THREE", "named from the file, in capitals", s.reels[0].name);

  // a cut dragged
  const before = s.reels[0].slices.slice(), cut = await page.locator(".cut:not(.first)").first().boundingBox();
  await page.mouse.move(cut.x + cut.width / 2, cut.y + cut.height / 2);
  await page.mouse.down();
  await page.mouse.move(cut.x + cut.width / 2 + 30, cut.y + cut.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  s = await state(page);
  check(s.reels[0].slices.length === 3 && s.reels[0].slices[1] > before[1], "a cut dragged right: its slice starts later", `${before} -> ${s.reels[0].slices}`);

  // the name: ten capitals at most
  await page.fill("#name", "fox & owl at night");
  check((await state(page)).reels[0].name === "FOX  OWL A", "a name is forced to ten capitals", (await state(page)).reels[0].name);

  // its wear
  const full = s.reels[0].bytes;
  await page.click('label:has(input[name=rate][value="2"])');
  await page.waitForTimeout(150);
  const half = (await state(page)).reels[0].bytes;
  check(half / full > 0.375 && half / full < 0.625, "half the rate: about half the size", `${full} -> ${half} B, ${(half / full).toFixed(2)}`);
  await page.click('label:has(input[name=rate][value="1"])');
  await page.waitForTimeout(150);
  await page.click('label:has(input[name=depth][value="4"])');
  await page.waitForTimeout(150);
  const four = (await state(page)).reels[0].bytes;
  check(four < full, "4 bits: smaller than 8", `${full} -> ${four} B`);
  check((await page.textContent("#reels")).includes("4 bits"), "the list says the reel's depth");

  // the preview: slice 2 sounds, from this thread and from the keys
  const two = await page.evaluate(() => Array.from(window.reelsPage.render(8000, { reel: 0, note: 37 })));
  check(rms(two) > 0.001, "the preview of slice 2 makes sound", "rms " + rms(two).toFixed(4));
  await page.keyboard.down("w");
  await page.waitForFunction(() => window.reelsPage.level() > 0.001, null, { timeout: 5000 }).catch(() => {});
  const lv = await page.evaluate(() => window.reelsPage.level());
  await page.keyboard.up("w");
  check(lv > 0.001, "slice 2 from the computer's key W, through the audio worklet", "level " + lv.toFixed(4));

  // the same samples as the host (tests/tape_bank.c): its bank, note 36 on its first slot, 1 s
  {
    const bank = Array.from(readFileSync(BANK)), b = readFileSync(F32), want = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
    const got = await page.evaluate(([bank, n]) => Array.from(window.reelsPage.render(n, { reel: 0, note: 36, vel: 127, bank: Uint8Array.from(bank) })), [bank, want.length]);
    let most = 0;
    for (let i = 0; i < want.length; i++) most = Math.max(most, Math.abs(got[i] - want[i]));
    check(got.length === want.length && most <= 1e-6 && rms(got) > 0.01, "the preview renders bank_f0 as build/host/tape_bank does",
          `${got.length} samples, largest difference ${most}${most === 0 ? " (exactly the same)" : ""}`);
  }

  // while a reel is being made again (a trim moved), it is not ready and there is no bank; then the bank holds what the
  // page says: half rate, its depth, its name, its samples, the cuts at round((cut - t0) * rate) of the reel's own
  await page.click('label:has(input[name=rate][value="2"])');
  await page.waitForTimeout(150);
  {
    const seen = await page.evaluate(async () => {
      const el = document.getElementById("trim-l"), out = [], t0 = performance.now();
      el.focus();
      for (let k = 0; k < 10; k++) el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      while (performance.now() - t0 < 4000) {
        const s = window.reelsPage.state();
        out.push([s.ready, window.reelsPage.bank() === null]);
        if (s.ready && performance.now() - t0 > 600) break;
        await new Promise((ok) => setTimeout(ok, 5));
      }
      return out;
    });
    const stale = seen.filter(([ready]) => !ready);
    check(stale.length > 0 && stale.every(([, none]) => none) && seen[seen.length - 1][0],
          "a reel being made again (its trim moved): not ready, no bank, then ready", `${stale.length} of ${seen.length} looks not ready`);
  }
  await settle(page, 1);
  {
    const got = await page.evaluate(async () => {
      const { checkBank } = await import("./bank.js");
      const b = window.reelsPage.bank(), s = window.reelsPage.state();
      return { slot: b && checkBank(b)[0], s };
    });
    const r = got.s.reels[0], rate = 14706 / 2, want = [0];
    for (const c of (r.cuts || []).slice().sort((a, b) => a - b)) { const v = Math.round((c - r.t0) * rate); if (v > want[want.length - 1] && v < r.samples) want.push(v); }
    const g = got.slot;
    check(g && r.t0 > 0.05 && g.rate === 2 && r.rate === 2 && g.shift === r.shift && g.name === r.name && g.mulaw.length === r.samples &&
          JSON.stringify(g.slices) === JSON.stringify(want) && JSON.stringify(r.slices) === JSON.stringify(want) && want.length === 3,
          "after a trim at half rate: the bank's reel is the page's (rate, depth, name, samples, the cuts' starts)",
          g ? `bank ${g.name}/${g.rate}/${g.shift}/${g.mulaw.length} ${JSON.stringify(g.slices)}; page t0 ${r.t0} want ${JSON.stringify(want)}` : "no bank");
  }

  await page.setInputFiles("#file", three);
  await settle(page, 2);
  await page.screenshot({ path: `${SHOTS}/session-two.png`, fullPage: true });
  check(!(await page.locator("#load").isDisabled()) && !(await state(page)).over, "two reels that fit: Load is offered");

  // a second, 30 s file: over the end, and by how much
  await page.setInputFiles("#file", long30);
  await settle(page, 3);
  s = await state(page);
  const meter = await page.textContent("#meter-text"), why = await page.textContent("#load-why");
  check(s.over > 0 && meter.includes(`Over by ${fmt(s.over)} bytes`), "30 s more: the meter is over, and says by how much", meter);
  check((await page.locator("#load").isDisabled()) && why.includes(fmt(s.over)), "Load is disabled and says by how much", why);
  check(await page.evaluate(() => window.reelsPage.bank() === null), "no bank to load while over");
  {
    // a reel longer than the whole tape cannot be heard as the FM-1 will: the page says so above the keys, and the
    // keys still play it, plainly, so what to keep can be chosen by ear
    const said = await page.textContent("#pv-status"), keys = page.locator("#keys button");
    const above = await page.evaluate(() => !!(document.getElementById("pv-status").compareDocumentPosition(document.getElementById("keys")) & Node.DOCUMENT_POSITION_FOLLOWING));
    check(/too long/i.test(said) && /plain/i.test(said) && /trim/i.test(said) && above, "a reel longer than the tape: said above the keys, with what to do", said);
    check((await keys.count()) > 0 && !(await keys.first().isDisabled()), "its keys are not dead");
    await keys.first().focus();
    await page.keyboard.down("Enter");
    await page.waitForTimeout(300);
    const on = await page.evaluate(() => window.reelsPage.state().plain);
    await page.keyboard.up("Enter");
    await page.waitForTimeout(100);
    const off = await page.evaluate(() => window.reelsPage.state().plain);
    check(on === 1 && off === 0, "a key held plays the slice plainly, and stops when let go", `${on} then ${off}`);
  }
  {
    // choosing the slices to keep: each slice of the sound is a row that can be heard and left out; the reel is then
    // the kept ones end to end, and smaller
    const sel = async () => { const st = await state(page); return { ...st.reels[st.selected], over: st.over, plain: st.plain }; };
    const before = await sel(), rows = page.locator("#pieces li");
    check(before.slices.length >= 3 && (await rows.count()) === before.slices.length, "the slices are listed, one a row", `${await rows.count()} rows, ${before.slices.length} slices`);
    await rows.nth(1).locator("button").click();
    await page.waitForTimeout(200);
    const hearing = (await sel()).plain;
    await rows.nth(1).locator("button").click();
    await page.waitForTimeout(100);
    check(hearing === 1 && (await sel()).plain === 0, "a row's Hear plays that slice, and stops it", `${hearing}`);
    await page.click("#keep-none");
    await page.waitForFunction(() => { const st = window.reelsPage.state(); return st.ready && st.reels[st.selected].slices.length === 1; }, null, { timeout: 10000 });
    await rows.nth(2).locator("input").check();
    await page.waitForFunction(() => { const st = window.reelsPage.state(); return st.ready && st.reels[st.selected].slices.length === 2; }, null, { timeout: 10000 });
    const two = await sel(), ts = [before.t0, ...before.cuts, before.t1], want = (ts[1] - ts[0]) + (ts[3] - ts[2]);
    check(two.drop.length === before.slices.length - 2 && Math.abs(two.seconds - want) < 0.01 && two.bytes < before.bytes / 4 && two.slices[0] === 0 &&
          Math.abs(two.slices[1] / two.samples - (ts[1] - ts[0]) / want) < 0.01,
          "all left out but the first and third: the reel is those two end to end, the second key the third slice", `${two.seconds.toFixed(2)} s (want ${want.toFixed(2)}), ${two.bytes} B of ${before.bytes}, starts ${two.slices.join(" ")} of ${two.samples}`);
    check(two.over === 0 && !(await page.locator("#load").isDisabled()) && !(await page.locator("#keys button").first().isDisabled()) && (await page.locator("#keys button").count()) === 2 &&
          !/too long/i.test(await page.textContent("#pv-status")), "now it fits: Load is offered, and its two keys play it as the FM-1 will", await page.textContent("#pv-status"));
    check(await rows.first().locator("input").isChecked() && !(await rows.nth(1).locator("input").isChecked()) && await rows.nth(2).locator("input").isChecked(), "the rows show which are kept");
    {
      // another sound brought now is a reel of its own: all its slices kept
      await page.setInputFiles("#file", three);
      await settle(page, 4);
      const fresh = await sel(), ticks = await rows.locator("input").evaluateAll((els) => els.map((e) => e.checked));
      check(fresh.drop.length === 0 && fresh.slices.length === 3 && ticks.length === 3 && ticks.every(Boolean), "a sound brought after: all its slices kept", `${fresh.drop.length} left out, ticks ${ticks.join()}`);
      // its trim moved (so it is cut anew): still all kept, and the slices left out before do not come back on the new cuts
      await rows.nth(1).locator("input").uncheck();
      await page.waitForFunction(() => { const st = window.reelsPage.state(); return st.ready && st.reels[st.selected].slices.length === 2; }, null, { timeout: 10000 });
      await page.click("#cut-silence");
      await page.waitForTimeout(300);
      const recut = await sel();
      check(recut.drop.length === 0 && recut.slices.length === 3, "Cut by silence again: every slice kept (what was left out goes with the old cuts)", `${recut.drop.length} left out, ${recut.slices.length} slices`);
      // (still cut by silence here) a click on a trim's handle that moves nothing leaves what was left out alone
      await rows.nth(1).locator("input").uncheck();
      await page.waitForFunction(() => { const st = window.reelsPage.state(); return st.ready && st.reels[st.selected].slices.length === 2; }, null, { timeout: 10000 });
      { const b = await page.locator("#trim-r").boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.up(); }
      await page.waitForTimeout(400);
      const held = await sel();
      check(held.drop.length === 1 && held.slices.length === 2, "a trim's handle clicked, not moved: what was left out stays left out", `${held.drop.length} left out, ${held.slices.length} slices`);
      await page.click("#keep-all");
      await page.waitForFunction(() => { const st = window.reelsPage.state(); return st.ready && st.reels[st.selected].slices.length === 3; }, null, { timeout: 10000 });
      // a cut added inside a slice that is left out: both halves stay out
      const whole = await sel(), tw = [whole.t0, ...whole.cuts, whole.t1], longest = tw.slice(1).map((t, i) => t - tw[i]).reduce((m, d, i, a) => (d > a[m] ? i : m), 0);
      await rows.nth(longest).locator("input").uncheck();
      await page.waitForFunction(() => { const st = window.reelsPage.state(); return st.ready && st.reels[st.selected].slices.length === 2; }, null, { timeout: 10000 });
      await page.click("#cut-add");
      await page.waitForTimeout(400);
      const halved = await sel();
      check(halved.cuts.length === 3 && halved.slices.length === 2 && halved.drop.length === 2, "a cut added inside a slice left out: both halves stay out", `${halved.cuts.length} cuts, ${halved.slices.length} kept, ${halved.drop.length} left out`);
      // a cut moved with the keys towards its neighbour stops short of it: no slice of no length
      await page.locator('#cuts [data-i="2"]').focus();
      for (let k = 0; k < 40; k++) await page.keyboard.press("Shift+ArrowLeft");
      await page.waitForTimeout(300);
      const near = (await sel()).cuts.slice().sort((x, y) => x - y);
      check(near.length === 3 && near[2] - near[1] >= 0.004 && near[1] - near[0] >= 0.004, "a cut moved onto its neighbour stops beside it", near.map((c) => c.toFixed(3)).join(" "));
      page.once("dialog", (d) => d.accept());
      await page.locator("#reels li").nth(3).locator('[data-act="del"]').click();
      await settle(page, 3);
      await page.locator("#reels li .pick").nth(2).click();
      await page.waitForTimeout(200);
    }
    await rows.first().locator("input").uncheck();
    await page.waitForFunction(() => { const st = window.reelsPage.state(); return st.ready && st.reels[st.selected].slices.length === 1; }, null, { timeout: 10000 });
    await rows.nth(2).locator("input").click();
    await page.waitForTimeout(300);
    check((await sel()).slices.length === 1 && await rows.nth(2).locator("input").isChecked(), "the last kept slice stays kept");
    await page.waitForFunction(() => window.reelsPage.state().saved, null, { timeout: 10000 });
    await page.reload();
    await settle(page, 3);
    await page.locator("#reels li .pick").nth(2).click();
    const back = await sel();
    check(back.drop.length === before.slices.length - 1 && back.slices.length === 1 && Math.abs(back.seconds - (ts[3] - ts[2])) < 0.01, "a reload keeps what was left out", `${back.drop.length} left out, ${back.seconds.toFixed(2)} s`);
    await page.click("#keep-all");
    await page.waitForFunction((n) => { const st = window.reelsPage.state(); return st.ready && st.reels[st.selected].slices.length === n; }, before.slices.length, { timeout: 10000 });
    const again = await sel();
    check(again.drop.length === 0 && again.bytes === before.bytes && again.slices.join() === before.slices.join() && again.over === before.over, "Keep all: the reel as it was", `${again.bytes} B`);
  }
  await page.screenshot({ path: `${SHOTS}/session-over.png`, fullPage: true });

  // kept across a reload
  await page.waitForFunction(() => window.reelsPage.state().saved, null, { timeout: 10000 });
  await page.reload();
  await settle(page, 3);
  s = await state(page);
  check(s.reels.length === 3 && s.reels[0].name === "FOX  OWL A" && s.reels[0].shift === 4 && s.reels[0].slices.length === 3,
        "a reload keeps the library", s.reels.map((r) => r.name + "/" + r.bits).join(", "));

  // too long, too fine, not sound
  for (const [path, what] of [[silent40, "a 40-minute silent WAV"], [hifi, "a 96 kHz stereo WAV"]]) {
    const n = (await state(page)).reels.length, t0 = Date.now();
    await page.setInputFiles("#file", path);
    const got = await page.waitForFunction((n) => {
      const s = window.reelsPage.state(), a = document.getElementById("alert").textContent;
      return (s.reels.length > n && s.ready) || a ? (a || "taken: " + document.getElementById("note").textContent) : false;
    }, n, { timeout: 20000 }).then((h) => h.jsonValue()).catch(() => null);
    const t = Date.now() - t0, t1 = Date.now();
    const alive = await page.evaluate(() => window.reelsPage.state().reels.length);
    check(got !== null && Date.now() - t1 < 2000 && alive >= n, `${what}: taken or refused with words within 20 s, and the page still answers`,
          `${(t / 1000).toFixed(1)} s: ${got}`);
  }
  await page.setInputFiles("#file", { name: "notes.wav", mimeType: "audio/wav", buffer: Buffer.from("These are words, not sound.\n".repeat(40)) });
  await page.waitForFunction(() => document.getElementById("alert").textContent.length > 0, null, { timeout: 10000 }).catch(() => {});
  const said = await page.textContent("#alert");
  check(said.includes("cannot be read"), "a text file named .wav: it cannot be read", said);
  check(errors.length === 0, "no errors in the whole session", errors.join(" | "));
  await ctx.close();
}

// ---------------------------------------------------------------- a reels file and a kept library that are not right
// a .bloomreels (store.js's format) of these reels, each with 0.5 s of a tone at 48 kHz unless it says otherwise
function reelsFile(name, reels) {
  const pcms = reels.map((r) => r.pcm || Int16Array.from({ length: 24000 }, (_, i) => Math.round(8000 * Math.sin(i / 10))));
  const meta = { version: 1, selected: 0, reels: reels.map((r, i) => ({ name: "REEL", rate: 1, shift: 0, gain: 0, normalise: true, fadeIn: 3, fadeOut: 20,
    auto: true, t0: 0, t1: 0.5, cuts: [], ...r, pcm: undefined, src: { rate: 48000, n: pcms[i].length, ...(r.src || {}) } })) };
  let json = Buffer.from(JSON.stringify(meta));
  if (json.length & 1) json = Buffer.concat([json, Buffer.from(" ")]);
  const head = Buffer.alloc(16);
  head.write("BLOOMREELS", 0); head[10] = 1; head.writeUInt32LE(json.length, 12);
  const path = `${WORK}/${name}`;
  writeFileSync(path, Buffer.concat([head, json, ...pcms.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))]));
  return path;
}
{
  const { page, ctx, errors } = await open();
  await page.setInputFiles("#open-file", reelsFile("bad.bloomreels", [
    { name: "hello!" }, { name: "DEPTH", shift: 1 }, { name: "RATE", rate: 4 },
    { name: "TIMES", t0: 3, t1: -1, cuts: ["x", 0.2, null, 9] }, { name: "FAST", src: { rate: 100 } }]));
  await page.waitForFunction(() => { const s = window.reelsPage.state(); return s.reels.length > 0 && s.ready; }, null, { timeout: 10000 }).catch(() => {});
  const s = await state(page), words = (await page.textContent("#alert")) + " " + (await page.textContent("#note"));
  check(errors.length === 0 && s.reels.map((r) => r.name).join() === "HELLO,DEPTH,RATE,TIMES" &&
        s.reels.every((r) => [1, 2, 3].includes(r.rate) && [0, 2, 3, 4].includes(r.shift) && r.ready) && await page.evaluate(() => window.reelsPage.bank() !== null),
        "a reels file with a bad name, depth, rate, times and rate of sound: put right or left out, and a bank made",
        `${s.reels.map((r) => r.name + "/" + r.rate + "/" + r.shift).join(", ")} ${errors.join(" | ")}`);
  check(/DEPTH/.test(words) && /RATE/.test(words) && /FAST/.test(words), "and it says what it put right and what it left out", words);
  const n = s.reels.length;
  await page.setInputFiles("#file", three);
  await page.waitForFunction((n) => window.reelsPage.state().reels.length === n + 1 && window.reelsPage.state().ready, n, { timeout: 10000 }).catch(() => {});
  check(errors.length === 0 && (await state(page)).reels.length === n + 1, "the page still takes a sound after it", errors.join(" | "));
  await ctx.close();
}
// a reel trimmed from past 1 s to the very end of its sound (96,679 samples at 48 kHz: there, a second of margin taken
// off by store.js puts the end a rounding past the kept sound's), saved and reloaded: the same bank, byte for byte, the
// same trim and cuts (as times from the trim's start: the kept sound starts a second before it), and nothing "put right"
{
  const { page, ctx, errors } = await open();
  await page.evaluate(() => window.reelsPage.addAudio(Float32Array.from({ length: 96679 }, (_, i) => {
    const t = i / 48000, on = [0.3, 1.3].some((a) => t > a && t < a + 0.35);
    return on ? Math.round(16384 * Math.sin(2 * Math.PI * 300 * t)) / 32768 : 0;   // (16-bit samples, as from a file)
  }), 48000, "round.wav"));
  await settle(page, 1);
  await page.focus("#trim-l");
  for (let k = 0; k < 11; k++) await page.keyboard.press("Shift+ArrowRight");
  await page.waitForTimeout(500);
  await page.waitForFunction(() => { const s = window.reelsPage.state(); return s.ready && s.saved; }, null, { timeout: 10000 });
  const before = await page.evaluate(() => ({ s: window.reelsPage.state().reels[0], b: Array.from(window.reelsPage.bank()) }));
  await page.reload();
  await settle(page, 1);
  const after = await page.evaluate(() => ({ s: window.reelsPage.state().reels[0], b: Array.from(window.reelsPage.bank() || []) }));
  const words = (await page.textContent("#alert")) + " " + (await page.textContent("#note"));
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  check(before.s.t0 > 1 && near(before.s.t1, 96679 / 48000) && after.b.length === before.b.length && after.b.every((v, i) => v === before.b[i]) &&
        near(after.s.t1 - after.s.t0, before.s.t1 - before.s.t0) && after.s.cuts.length === before.s.cuts.length &&
        after.s.cuts.every((c, i) => near(c - after.s.t0, before.s.cuts[i] - before.s.t0)) && !/Put right/.test(words) && errors.length === 0,
        "a trim from past 1 s to the sound's end, saved and reloaded: the same bank byte for byte, the same trim, nothing put right",
        `t0 ${before.s.t0} -> ${after.s.t0}, t1 ${before.s.t1} -> ${after.s.t1}, bank ${before.b.length} -> ${after.b.length} B; "${words.trim()}"`);
  await ctx.close();
}
// names that only differ in case are not "put right"; a long list of what was left out is said short
{
  const { page, ctx, errors } = await open();
  await page.setInputFiles("#open-file", reelsFile("names.bloomreels", [{ name: "hello" }, { name: "Owl " },
    ...Array.from({ length: 30 }, (_, i) => ({ name: "A VERY LONG NAME THAT A FILE CAN HOLD " + i, src: { rate: 100 } }))]));
  await page.waitForFunction(() => { const s = window.reelsPage.state(); return s.reels.length === 2 && s.ready; }, null, { timeout: 10000 }).catch(() => {});
  const s = await state(page), note = await page.textContent("#note"), alert = await page.textContent("#alert");
  check(s.reels.map((r) => r.name).join() === "HELLO,OWL" && !/its name/.test(note) && errors.length === 0,
        "a name only in small letters, or with a space after it: taken as it is, nothing said", `${s.reels.map((r) => r.name).join()}; "${note}"`);
  check(alert.length > 0 && alert.length <= 300 && /30/.test(alert), "thirty reels left out: said in a line, with how many", `${alert.length} characters: "${alert}"`);
  await ctx.close();
}
for (const [what, value] of [
  ["a kept reel with a bad rate, depth, name and times, and one with no sound", "reels"],
  ["a kept library that is not one at all", "junk"]]) {
  const { page, ctx, errors } = await open();
  await page.evaluate((value) => new Promise((ok, no) => {
    const q = indexedDB.open("bloom-reels", 1);
    q.onupgradeneeded = () => q.result.createObjectStore("library");
    q.onsuccess = () => {
      const pcm = Int16Array.from({ length: 24000 }, (_, i) => Math.round(8000 * Math.sin(i / 10)));
      const v = value === "junk" ? "not a library" : { version: 1, selected: 9, reels: [
        { name: "bad!", rate: 4, shift: 1, gain: "x", normalise: true, fadeIn: 3, fadeOut: 20, auto: true, t0: -5, t1: 99, cuts: ["a", 0.2], src: { rate: 48000, pcm } },
        { name: "NONE", rate: 1, shift: 0, t0: 0, t1: 1, cuts: [], src: { rate: 1, pcm: [1, 2] } }] };
      const t = q.result.transaction("library", "readwrite");
      t.objectStore("library").put(v, "now");
      t.oncomplete = () => { q.result.close(); ok(); };
      t.onerror = () => no(t.error);
    };
  }), value);
  await page.reload();
  await page.waitForFunction(() => window.reelsPage && window.reelsPage.state().preview !== "loading" && window.reelsPage.state().ready, null, { timeout: 10000 }).catch(() => {});
  const s = await state(page), words = (await page.textContent("#alert")) + " " + (await page.textContent("#note"));
  let offer = true;
  if (value === "junk") {                        // the offer to clear it, taken: then it is gone and new reels are kept
    offer = await page.locator("#clear-store").isVisible().catch(() => false);
    if (offer) {
      await page.click("#clear-store");
      await page.waitForFunction(() => document.getElementById("note").textContent.startsWith("Cleared"), null, { timeout: 5000 }).catch(() => {});
      offer = (await page.textContent("#note")).startsWith("Cleared") && !(await page.locator("#clear-store").isVisible());
    }
  }
  await page.setInputFiles("#file", three);
  await page.waitForFunction((n) => window.reelsPage.state().reels.length === n + 1 && window.reelsPage.state().ready, s.reels.length, { timeout: 10000 }).catch(() => {});
  const after = await state(page);
  check(errors.length === 0 && after.reels.length === s.reels.length + 1 && after.reels.every((r) => r.ready) && words.trim().length > 0 && offer &&
        (value === "junk" ? s.reels.length === 0 : s.reels.length === 1 && s.reels[0].name === "BAD"),
        `${what}: the page loads, says so, and works`, `${s.reels.map((r) => r.name + "/" + r.rate + "/" + r.shift).join(", ")}; "${words.trim()}"; ${errors.join(" | ")}`);
  await ctx.close();
}

// ---------------------------------------------------------------- the microphone (Chromium's fake one: a beep)
// Only with REELS_MIC=1: even with the fake device, the computer may ask its person for the microphone (macOS did).
if (process.env.REELS_MIC === "1") {
  const mic = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const ctx = await mic.newContext({ viewport: { width: 1280, height: 1000 }, permissions: ["microphone"] });
  await ctx.addInitScript(fakeMidi, { midi: "refuse" });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.reelsPage && window.reelsPage.state().preview !== "loading");
  await page.click("#rec");
  await page.waitForTimeout(1500);
  const counting = await page.textContent("#rec-time");
  await page.click("#rec");
  await page.waitForFunction(() => { const s = window.reelsPage.state(); return s.reels.length === 1 && s.ready; }, null, { timeout: 10000 }).catch(() => {});
  const s = await page.evaluate(() => window.reelsPage.state());
  check(s.reels.length === 1 && s.reels[0].seconds > 0.8 && s.reels[0].name.startsWith("VOICE") && errors.length === 0,
        "a recording from the (fake) microphone becomes a reel", `${counting}; ${s.reels.map((r) => r.name + " " + r.seconds.toFixed(2) + " s").join(", ")} ${errors.join(" | ")}`);
  await mic.close();
}

// ---------------------------------------------------------------- loading: the FM-1 (simulated) and the emulator
const txt = (page, sel) => page.evaluate((sel) => document.querySelector(sel)?.textContent ?? "", sel);   // ("" when it is not there)
const words = async (page) => `${await txt(page, "#link-status")} | ${await txt(page, "#link-alert")}`;
const linkDone = (page, ms = 20000) => page.waitForFunction(() => { const l = window.reelsPage.state().link; return l && !l.busy; }, null, { timeout: ms }).catch(() => {});
const press = (page, sel) => page.click(sel, { timeout: 5000 }).catch(() => {});   // (a button not there: its check fails, the rest runs)
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
async function twoReels(page) {                   // HELLO (three words, so three slices) and DRONE LOW
  await page.evaluate(async () => {
    const make = (sec, f) => Float32Array.from({ length: Math.round(48000 * sec) }, (_, i) => f(i / 48000));
    const word = (t, a, b) => (t > a && t < b ? Math.sin(Math.PI * (t - a) / (b - a)) : 0);
    await window.reelsPage.addAudio(make(1.6, (t) => [0.1, 0.6, 1.1].reduce((s, a) => s + word(t, a, a + 0.3), 0) * Math.sin(2 * Math.PI * 220 * t * (1 + 0.3 * t))), 48000, "hello.wav");
    await window.reelsPage.addAudio(make(1.2, (t) => word(t, 0.05, 1.15) * Math.sin(2 * Math.PI * 110 * t)), 48000, "drone-low.wav");
  });
  await settle(page, 2);
}
const reelsOf = (s) => s.reels.map((r) => ({ name: r.name, slices: r.slices, samples: r.samples, bytes: r.bytes, rate: r.rate, shift: r.shift }));

// the simulated FM-1, a firmware whose room is 163,624 (W3 free)
{
  const { page, ctx, errors } = await open(1280, 1000, { midi: "fm1", room: 163624, ms: 300 });
  page.on("dialog", (d) => d.accept());
  await twoReels(page);
  const fm1 = (f) => page.evaluate(f);
  check(await fm1(() => !window.fm1Asked), "nothing asks for MIDI until a button is pressed");
  await press(page, "#load");
  await page.waitForSelector("#link-ask", { state: "visible", timeout: 10000 }).catch(() => {});
  const ask = await txt(page, "#link-ask");
  check(/quiet/i.test(ask) && /replace/i.test(ask) && await page.locator("#link-ask").isVisible().catch(() => false),
        "before the first load: the FM-1 goes quiet while it loads, and the reels on it are replaced", ask.trim());
  check(/M-VAVE's own firmware/.test(ask), "before the first load onto the FM-1: what it does to M-VAVE's own firmware's flash is said", ask.trim());
  check((await state(page)).room === 163624 && (await txt(page, "#meter-text")).includes(fmt(163624)),
        "the room is the FM-1's (163,624), on the meter too", await txt(page, "#meter-text"));
  await press(page, "#link-go");
  await linkDone(page);
  let got = await page.evaluate(async () => {
    const { checkBank } = await import("./bank.js"), b = window.reelsPage.bank();
    let slots = -1;
    try { slots = checkBank(b, true).filter(Boolean).length; } catch (e) { slots = e.message; }
    return { dev: Array.from(window.fm1.bank), page: Array.from(b), slots };
  });
  check(got.dev.length > 0 && same(got.dev, got.page) && got.slots === 2 && /Loaded 2 reels/.test(await words(page)),
        "Load: the FM-1 has the page's bank byte for byte (laid out for W3), and the page says so", `${got.dev.length} B; ${got.slots}; ${await words(page)}`);
  const loaded = got.page;
  {
    const w = await words(page), how = await txt(page, "#play-how"), first = (await state(page)).reels[0].name;
    check(/PRESET/.test(w) && /past 80/.test(w) && w.includes("81 " + first) && /81 and 82/.test(w),
          "Load: the page then says how to reach the reels on the FM-1 (PRESET past 80, 81 and its name)", w);
    check(await page.locator("#play-how").isVisible() && /PRESET/.test(how) && /past 80/.test(how) && how.includes("81 " + first) && /lowest F/.test(how),
          "the tape's panel keeps the steps to play a reel on the FM-1 in view", how.replace(/\s+/g, " ").slice(0, 200));
    const nums = await page.locator("#reels .slot").allTextContents();
    check(nums.join() === "81,82", "each reel in the list has its sound's number on the FM-1 (81, 82)", nums.join());
  }
  await press(page, "#load");
  await linkDone(page);
  check(!(await page.locator("#link-ask").isVisible()) && await fm1(() => window.fm1.fresh) === 2 && /Loaded 2 reels/.test(await words(page)),
        "a second load in the session goes without asking again", await words(page));

  await fm1(() => { window.fm1.busy = true; });
  await press(page, "#load");
  await linkDone(page);
  check(/stop the FM-1 first/.test(await txt(page, "#link-alert")), "while it plays: stop the FM-1 first", await words(page));
  await fm1(() => { window.fm1.busy = false; window.fm1.refuse = true; });
  await press(page, "#load");
  await linkDone(page);
  check(/refused/.test(await txt(page, "#link-alert")), "a bank the FM-1 refuses: said in words", await words(page));
  await fm1(() => { window.fm1.refuse = false; window.fm1.dropAfter = 3; });
  await press(page, "#load");
  await linkDone(page);
  check(/try again/i.test(await txt(page, "#link-alert")) && /no reels of yours/.test(await txt(page, "#link-alert")),
        "the cable pulled during a load: the link dropped, try again, and the FM-1 may have no reels of yours now", await words(page));
  // pressed again after a stop (the FM-1 has ended that load by then; the platform's write is still open to be resumed):
  // the load starts from a write of its own, so nothing of the old one is met, and no fault is said
  const k = async () => fm1(() => ({ fresh: window.fm1.fresh, n: window.fm1.statuses.length, beginFrames: window.fm1.beginFrames, begins: window.fm1.begins, resumed: window.fm1.resumed }));
  const again = async (what) => {
    await page.waitForTimeout(300);
    const k0 = await k();
    await fm1(() => { window.fm1.deaf = false; });
    await press(page, "#load");
    await linkDone(page);
    const got = await fm1(() => ({ dev: Array.from(window.fm1.bank), begins: window.fm1.begins, fresh: window.fm1.fresh, resumed: window.fm1.resumed, st: window.fm1.statuses.slice() }));
    const st = got.st.slice(k0.n).filter((x) => !/^[012]:/.test(x)), w = await words(page);   // (but the list, reads and sums)
    check(same(got.dev, loaded) && got.begins - k0.begins === 1 && got.fresh - k0.fresh === 1 && got.resumed === k0.resumed && st[0] === "6:0" && !st.some((x) => /^[45]:6/.test(x)) &&
          /Loaded 2 reels/.test(w) && !/memory|refused|fault/.test(w),
          `${what}, then Load pressed again: a write of its own (the old one ended first), loaded at once, no fault said`,
          `begins +${got.begins - k0.begins}, fresh +${got.fresh - k0.fresh}, ${st.slice(0, 4).join(" ")}; ${w}`);
  };
  await again("the cable pulled mid-load");
  // the begin heard, then nothing (the cable out before the first data frame was written), past the FM-1's five seconds
  await fm1(() => { window.fm1.dropAfter = 0; });
  await press(page, "#load");
  await linkDone(page);
  check(/no reels of yours/.test(await txt(page, "#link-alert")), "the cable pulled just after the begin: said", await words(page));
  await again("the begin answered and then nothing, past its five seconds");

  // the write ended on the device partway (switched off and on, a delete from elsewhere): one fresh begin, and loaded
  let k0 = await k();
  await fm1(() => { window.fm1.endAfter = 3; });
  await press(page, "#load");
  await linkDone(page);
  got = await fm1(() => ({ dev: Array.from(window.fm1.bank), fresh: window.fm1.fresh, st: window.fm1.statuses.slice() }));
  check(same(got.dev, loaded) && got.fresh - k0.fresh === 2 && got.st.slice(k0.n).includes("4:7") && /Loaded 2 reels/.test(await words(page)),
        "the write ended on the FM-1 mid-load (7, next 0): one fresh begin, and loaded", `fresh +${got.fresh - k0.fresh}; ${await words(page)}`);
  k0 = await k();
  await fm1(() => { window.fm1.endAlways = true; });
  await press(page, "#load");
  await linkDone(page);
  got = await fm1(() => window.fm1.statuses.slice());
  const sevens = got.slice(k0.n).filter((x) => x === "4:7").length;
  check(!(await state(page)).link.busy && sevens >= 1 && sevens <= 8 && /ended/.test(await txt(page, "#link-alert")),
        "a write that keeps ending on the FM-1: the page stops after a few frames and says so", `${sevens} refused frames; ${await words(page)}`);
  await fm1(() => { window.fm1.endAlways = false; });
  await again("a write that kept ending");
  await fm1(() => { window.fm1.dropAtCommit = true; });
  await press(page, "#load");
  await linkDone(page);
  check(/no reels of yours/.test(await txt(page, "#link-alert")), "the cable pulled at the commit: said", await words(page));
  await again("the commit unheard and the load lapsed");
  k0 = await k();
  await fm1(() => { window.fm1.loseCommit = true; });
  await press(page, "#load");
  await linkDone(page);
  got = await fm1(() => ({ dev: Array.from(window.fm1.bank), st: window.fm1.statuses.slice() }));
  check(same(got.dev, loaded) && got.st.slice(k0.n).includes("5:lost") && got.st.slice(k0.n).includes("2:0") && /Loaded 2 reels/.test(await words(page)),
        "a commit done whose answer was lost: the FM-1's sum shows the bank there, and it says loaded", `${got.st.slice(-4).join(" ")}; ${await words(page)}`);
  await fm1(() => { window.fm1.loseCommit = true; window.fm1.deafSum = true; });
  await press(page, "#load");
  await linkDone(page);
  check(/may have loaded/.test(await txt(page, "#link-alert")) && /may have none/.test(await txt(page, "#link-alert")) &&
        /Read from the FM-1/.test(await txt(page, "#link-alert")) && !/partway/.test(await txt(page, "#link-alert")),
        "a commit's answer lost and then its sum unanswered: it may have loaded or not, and Read from the FM-1 says which", await words(page));
  await fm1(() => { window.fm1.deafSum = false; });
  await again("a commit's answer lost, its sum unanswered");
  k0 = await k();
  await fm1(() => { window.fm1.refuse = true; window.fm1.loseCommit = true; });
  await press(page, "#load");
  await linkDone(page);
  got = await fm1(() => ({ fresh: window.fm1.fresh, st: window.fm1.statuses.slice(), n: window.fm1.bank.length }));
  check(/refused/.test(await txt(page, "#link-alert")) && got.fresh - k0.fresh === 2 && got.n === 0,
        "a bank refused whose answer was lost (7 on the commit again, no such bank there): loaded once more from the start, and its refusal said",
        `fresh +${got.fresh - k0.fresh}; ${got.st.slice(k0.n).filter((x) => /^[25]/.test(x)).join(" ")}; ${await words(page)}`);
  await fm1(() => { window.fm1.refuse = false; });
  await again("a bank refused");
  await fm1(() => { window.fm1.limit = 1000; });
  await press(page, "#load");
  await linkDone(page);
  check(/holds/.test(await txt(page, "#link-alert")) && /12,707/.test(await txt(page, "#link-alert")), "a begin refused as too big (4): said with both figures", await words(page));
  await fm1(() => { window.fm1.limit = Infinity; window.fm1.beginMs = 1000; });
  k0 = await k();
  await press(page, "#load");
  await linkDone(page);
  got = await fm1(() => ({ frames: window.fm1.beginFrames, fresh: window.fm1.fresh, dev: Array.from(window.fm1.bank) }));
  check(got.frames - k0.beginFrames >= 2 && got.fresh - k0.fresh === 1 && same(got.dev, loaded) && /Loaded 2 reels/.test(await words(page)),
        "a begin slower than its wait (the erase): sent again meanwhile, harmlessly (one fresh write), and loaded",
        `${got.frames - k0.beginFrames} begins sent, fresh +${got.fresh - k0.fresh}; ${await words(page)}`);
  await fm1(() => { window.fm1.beginMs = 0; });
  // a commit frame lost: sent again within the FM-1's five seconds (the second send) it is taken; the third send comes
  // after them, the FM-1 has ended the load and answers 6, which is not the bank refused: one more load, from the start
  for (const [times, what, fresh] of [[1, "once, sent again inside its five seconds: taken", 1], [2, "twice, the third after its five seconds: 6, and loaded once more from the start", 2]]) {
    k0 = await k();
    await page.evaluate((t) => { window.fm1.unheardCommit = t; }, times);
    await press(page, "#load");
    await linkDone(page);
    got = await fm1(() => ({ dev: Array.from(window.fm1.bank), fresh: window.fm1.fresh, st: window.fm1.statuses.slice() }));
    check(same(got.dev, loaded) && got.st.slice(k0.n).includes("5:unheard") && got.fresh - k0.fresh === fresh && /Loaded 2 reels/.test(await words(page)),
          `a commit frame lost ${what}; loaded`, `fresh +${got.fresh - k0.fresh}; ${got.st.slice(k0.n).filter((x) => x.startsWith("5")).join(" ")}; ${await words(page)}`);
  }
  await fm1(() => { window.fm1.unheardCommit = 3; });
  await press(page, "#load");
  await linkDone(page);
  check(/stopped answering/.test(await txt(page, "#link-alert")) && /no reels of yours/.test(await txt(page, "#link-alert")),
        "a commit never heard: stopped answering, and the FM-1 has no reels of yours", await words(page));
  await fm1(() => { window.fm1.unheardCommit = 0; });
  await again("the commit never heard");
  // a 7 with next 0 on the very first data frame: a fresh begin too
  k0 = await k();
  await fm1(() => { window.fm1.endAfter = 0; });
  await press(page, "#load");
  await linkDone(page);
  got = await fm1(() => ({ dev: Array.from(window.fm1.bank), fresh: window.fm1.fresh }));
  check(same(got.dev, loaded) && got.fresh - k0.fresh === 2 && /Loaded 2 reels/.test(await words(page)),
        "the write ended before its first frame (7, next 0, at 0): a fresh begin, and loaded", `fresh +${got.fresh - k0.fresh}; ${await words(page)}`);
  // 6 in the data: one more load from the start whatever came before it; there too, on a pass with every answer
  // first time and promptly, it is said as the memory
  k0 = await k();
  await fm1(() => { window.fm1.dataSix = true; });
  await press(page, "#load");
  await linkDone(page);
  got = await fm1(() => window.fm1.fresh);
  check(/memory/.test(await txt(page, "#link-alert")) && !/refused/.test(await txt(page, "#link-alert")) && got - k0.fresh === 2,
        "6 in the data: loaded once more from the start, and 6 again on that clean pass said as the memory", `fresh +${got - k0.fresh}; ${await words(page)}`);
  await fm1(() => { window.fm1.dataSix = false; });
  await again("its memory refusing");
  await fm1(() => { window.fm1.deafDelete = true; });
  await press(page, "#load");
  await linkDone(page);
  check(/may still have its old reels/.test(await txt(page, "#link-alert")) && /Read from the FM-1 to see what it holds/.test(await txt(page, "#link-alert")),
        "the load's first request never answered: it may still have its old reels, and how to tell", await words(page));
  await fm1(() => { window.fm1.deafDelete = false; });
  await again("the load's first request never answered");
  await fm1(() => { window.fm1.deafBegin = true; });
  await press(page, "#load");
  await linkDone(page);
  check(/stopped answering/.test(await txt(page, "#link-alert")) && /no reels of yours/.test(await txt(page, "#link-alert")) && !/old reels/.test(await txt(page, "#link-alert")),
        "the begin never answered (its old reels were cleared just before): stopped answering, no reels of yours", await words(page));
  await fm1(() => { window.fm1.deafBegin = false; });
  await again("the begin never answered");
  await fm1(() => { window.fm1.unheardData = 3; });
  await press(page, "#load");
  await linkDone(page);
  check(/stopped answering/.test(await txt(page, "#link-alert")) && /no reels of yours/.test(await txt(page, "#link-alert")),
        "a data frame never heard (three sends): stopped answering, no reels of yours", await words(page));
  await again("a data frame never heard");
  // frames and answers lost along the way, with the FM-1's five seconds as they are: inside them the load goes on;
  // past them (a third send) the FM-1 has ended it, and it is loaded once more from the start; never "refused"
  for (const [what, set, fresh] of [
    ["the first request's answer lost", { loseDelete: true }, 1],
    ["a begin's answer lost once", { loseBegin: 1 }, 1],
    ["a begin's answers lost twice (the third after its five seconds)", { loseBegin: 2 }, 2],
    ["a data frame unheard once", { unheardData: 1 }, 1],
    ["a data frame unheard twice (the third send after its five seconds)", { unheardData: 2 }, 2],
    ["a middle frame's answer lost once", { loseData: "mid", loseTimes: 1 }, 1],
    ["a middle frame's answers lost twice (the third after its five seconds)", { loseData: "mid", loseTimes: 2 }, 2],
    ["the last frame's answer lost once", { loseData: "last", loseTimes: 1 }, 1],
    ["the last frame's answers lost twice, the third after the FM-1's five seconds (sent again, no bytes: no new five seconds)",
     { loseData: "last", loseTimes: 2 }, 2]]) {
    k0 = await k();
    await page.evaluate((o) => Object.assign(window.fm1, o), set);
    await press(page, "#load");
    await linkDone(page);
    got = await fm1(() => ({ dev: Array.from(window.fm1.bank), fresh: window.fm1.fresh, st: window.fm1.statuses.slice() }));
    check(same(got.dev, loaded) && got.fresh - k0.fresh === fresh && /Loaded 2 reels/.test(await words(page)) && !/memory|refused|fault/.test(await words(page)),
          `${what}: loaded`, `fresh +${got.fresh - k0.fresh}; ${got.st.slice(k0.n).filter((x) => !x.startsWith("4:0")).join(" ")}; ${await words(page)}`);
    await fm1(() => Object.assign(window.fm1, { loseData: "", loseTimes: 0 }));
  }

  await fm1(() => { window.fm1.slowMs = 6; });
  await press(page, "#load");
  const mid = await page.waitForFunction(() => { const p = document.getElementById("link-progress"); return !p.hidden && p.value > 0.1 && p.value < 0.9 ? p.value : false; },
    null, { timeout: 10000 }).then((h) => h.jsonValue()).catch(() => null);
  check(mid !== null && /Loading/.test(await txt(page, "#link-status")), "a load shows how far it has come", `${mid}; ${await words(page)}`);
  await linkDone(page, 30000);
  await fm1(() => { window.fm1.slowMs = 0; });

  const was = reelsOf(await state(page));
  await press(page, "#read");
  await linkDone(page);
  const s = await state(page);
  const back = await page.evaluate(() => Array.from(window.reelsPage.bank() || []));
  check(JSON.stringify(reelsOf(s)) === JSON.stringify(was) && same(back, loaded) && /Read 2 reels/.test(await words(page)),
        "Read: the FM-1's reels in the library (names, rates, depths, slices, samples, sizes), the same bank byte for byte",
        `${JSON.stringify(reelsOf(s).map((r) => [r.name, r.slices.length, r.samples, r.bytes]))} vs ${JSON.stringify(was.map((r) => [r.name, r.slices.length, r.samples, r.bytes]))}`);
  check(/Read 2 reels/.test(await words(page)) && /copy/i.test(await words(page)), "and it says their sound is the FM-1's copy", await words(page));
  for (const [what, set, want] of [["the FM-1 cannot read its memory (6)", { readStatus: 6 }, /could not read/],
                                   ["reading the reels not allowed (3)", { readStatus: 3 }, /does not let/],
                                   ["a size larger than any bank", { claims: 900000 }, /more than/]]) {
    const n = await fm1(() => window.fm1.statuses.length);
    await page.evaluate((o) => Object.assign(window.fm1, o), set);
    await press(page, "#read");
    await linkDone(page);
    const reads = (await fm1(() => window.fm1.statuses.slice())).slice(n).filter((x) => x.startsWith("1:")).length;
    check(want.test(await txt(page, "#link-alert")) && (set.claims ? reads === 0 : true) && JSON.stringify(reelsOf(await state(page))) === JSON.stringify(was),
          `Read: ${what}: said as it is, the library kept`, await words(page));
    await fm1(() => Object.assign(window.fm1, { readStatus: 0, claims: null }));
  }
  await fm1(() => { window.fm1.bank = window.fm1.bank.slice(); window.fm1.bank[900] ^= 0x55; });
  await press(page, "#read");
  await linkDone(page);
  check(/damaged/.test(await txt(page, "#link-alert")) && JSON.stringify(reelsOf(await state(page))) === JSON.stringify(was),
        "a damaged bank read back: refused in words, the library left as it was", await words(page));
  await press(page, "#clear-fm1");
  await linkDone(page);
  check(await fm1(() => window.fm1.bank.length === 0) && /[Cc]leared/.test(await words(page)), "Clear: the FM-1 has no reels of yours", await words(page));
  check(errors.length === 0, "no errors while loading, reading and clearing", errors.join(" | "));
  await ctx.close();
}
// the browser said no to MIDI; MIDI allowed and no FM-1; no Web MIDI at all (Firefox, Safari)
for (const [midi, want, what] of [["refuse", /[Aa]llow/, "MIDI not allowed"], ["empty", /No FM-1/, "no FM-1 plugged in"]]) {
  const { page, ctx, errors } = await open(1280, 1000, { midi });
  await twoReels(page);
  await press(page, "#load");
  await linkDone(page);
  check(want.test(await txt(page, "#link-alert")) && errors.length === 0, `${what}: said in words`, await words(page));
  await ctx.close();
}
{
  const { page, ctx, errors } = await open(1280, 1000, { midi: "none" });
  await twoReels(page);
  const why = await txt(page, "#link-why");
  check(/Chrome/.test(why) && /Edge/.test(why) && await page.locator("#load").isDisabled() && await page.locator("#try-emu").isEnabled().catch(() => false) &&
        await page.locator("#save-file").isEnabled() && errors.length === 0,
        "no Web MIDI: the page says so, and still offers the emulator and a file", why.trim());
  await ctx.close();
}

// two FM-1s with BLOOM answering: said, nothing sent
{
  const { page, ctx, errors } = await open(1280, 1000, { midi: "fm1", room: 155432, ms: 300, twins: true });
  await twoReels(page);
  await press(page, "#load");
  await linkDone(page);
  const begins = await page.evaluate(() => window.fm1.begins + window.fm1b.begins);
  check(/Two FM-1s/.test(await txt(page, "#link-alert")) && begins === 0 && errors.length === 0, "two FM-1s answering: said, and nothing sent", await words(page));
  await ctx.close();
}
// "Load them" while a reel is being made again says so; leaving the page during a load is asked about
{
  const { page, ctx, errors } = await open(1280, 1000, { midi: "fm1", room: 155432, ms: 300 });
  await twoReels(page);
  await press(page, "#load");
  await page.waitForSelector("#link-ask", { state: "visible", timeout: 10000 }).catch(() => {});
  await page.evaluate(() => { const el = document.getElementById("trim-l"); el.focus(); el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  await press(page, "#link-go");
  check(/being made/.test(await txt(page, "#link-alert")) && await page.evaluate(() => window.fm1.begins === 0), "Load them while a reel is being made again: said, nothing sent", await words(page));
  await settle(page, 2);
  await press(page, "#load");
  await page.waitForSelector("#link-ask", { state: "visible", timeout: 10000 }).catch(() => {});
  await page.evaluate(() => { window.fm1.slowMs = 10; });
  await press(page, "#link-go");
  await page.waitForFunction(() => document.getElementById("link-progress").value > 0.1, null, { timeout: 10000 }).catch(() => {});
  const asked = new Promise((ok) => page.once("dialog", (d) => { ok(d.type()); d.dismiss().catch(() => {}); }));
  await page.close({ runBeforeUnload: true });
  const type = await Promise.race([asked, new Promise((ok) => setTimeout(() => ok("none"), 3000))]);
  const left = page.isClosed();
  if (!left) await linkDone(page, 30000);
  const w = left ? "(the page closed)" : await words(page);
  check(type === "beforeunload" && !left && /Loaded 2 reels/.test(w) && errors.length === 0,
        "leaving the page during a load: the browser asks first, and staying lets it finish", `${type}; ${w}`);
  await ctx.close();
}

// the emulator in a second tab (its port part): load, REEL 6 on the tape track, a slice heard, read back, busy while
// its sequencer plays, kept across a reload (emu = ["data"]), cleared; the FM-1 (simulated) still warned of after it
{
  const { page, ctx, errors } = await open(1280, 1000, { midi: "fm1", room: 155432, ms: 300 });
  page.on("dialog", (d) => d.accept());
  const emu = await ctx.newPage(), emuErrors = [];
  emu.on("pageerror", (e) => emuErrors.push(String(e)));
  const said = () => emu.evaluate(() => document.getElementById("said").textContent.toUpperCase());
  const sleep = (ms) => emu.waitForTimeout(ms);
  async function switchOn() {
    await emu.click("#go");
    await emu.waitForFunction(() => document.getElementById("status").textContent.startsWith("On"), null, { timeout: 20000 });
    await emu.evaluate(() => {                    // its level every 10 ms (as tests/emu_test.mjs taps it)
      const an = gain.context.createAnalyser(), buf = new Float32Array(512);
      an.fftSize = 512; node.connect(an); window.lv = [];
      setInterval(() => { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; window.lv.push(Math.sqrt(s / 512)); }, 10);
    });
    await sleep(3600);
  }
  const centre = (what, name) => emu.evaluate(([what, name]) => {
    const c = what === "key" ? keys[name] : what === "btn" ? buttons[name] : knobs[name];
    c.hit.scrollIntoView({ block: "center" });
    const q = c.hit.getBoundingClientRect();
    return [q.x + q.width / 2, q.y + q.height / 2];
  }, [what, name]);
  async function tap(what, name, ms = 90) { const [x, y] = await centre(what, name); await emu.mouse.move(x, y); await emu.mouse.down(); await sleep(ms); await emu.mouse.up(); await sleep(70); }
  async function turn(name, n) {
    const [x, y] = await centre("knob", name);
    await emu.mouse.move(x, y);
    for (let i = 0; i < Math.abs(n); i++) { await emu.mouse.wheel(0, n > 0 ? -100 : 100); await sleep(25); }
    await sleep(700);
  }
  const keyLevel = async (k) => { const m = await emu.evaluate(() => window.lv.length); await tap("key", k, 300); await sleep(300); return emu.evaluate((m) => Math.max(0, ...window.lv.slice(m)), m); };
  const saidSoon = (text, ms = 6000) => emu.waitForFunction((t) => document.getElementById("said").textContent.toUpperCase().includes(t), text, { timeout: ms }).then(() => true).catch(() => false);

  await emu.goto(EMU);
  await switchOn();
  await page.bringToFront();
  await twoReels(page);
  const names = (await state(page)).reels.map((r) => r.name);
  await press(page, "#try-emu");
  await linkDone(page, 30000);
  check(await saidSoon("REELS LOADED 2") && /Loaded 2 reels/.test(await words(page)) && /emulator/.test(await words(page)) && !(await page.locator("#link-ask").isVisible()),
        "Try in the emulator: nothing is asked first (it is not an FM-1), and its screen reader says REELS LOADED 2", `${await said()}; ${await words(page)}`);

  await emu.bringToFront();
  const knobNames = await emu.evaluate(() => Object.keys(knobs));
  const ALGO = knobNames.find((n) => n.startsWith("ALGO")), K1 = knobNames.find((n) => n.endsWith("1"));
  await tap("btn", "SEQ"); await sleep(200); await turn(ALGO, 5); await tap("btn", "EDIT"); await sleep(500);
  const page1 = await said();
  let before = "", found = -1;
  for (let i = 0; i < 14 && found < 0; i++) {
    const last = await said();
    await turn(K1, 1);
    if ((await said()).startsWith(`REEL ${names[0]}`)) { found = i; before = last; }
  }
  await turn(K1, 1);
  const next = await said();
  check(page1.includes("TAPE") && found >= 0 && /^REEL [A-Z]+/.test(before) && !before.includes("EMPTY") && next.startsWith(`REEL ${names[1]}`),
        "on its tape track the slot after the six films (REEL 6) names the first reel, REEL 7 the second", `${page1.slice(0, 40)}…; ${before} -> REEL ${names[0]} -> ${next}`);
  await turn(K1, 1);
  const empty = await said(), quiet = await keyLevel(0);
  await turn(K1, -2);
  const loud = await keyLevel(0);
  check(empty.startsWith("REEL EMPTY") && loud > 0.01 && quiet < 0.003, "a slice key gives sound on the first reel (an empty slot gives none)",
        `${names[0]} ${loud.toFixed(3)}, ${empty} ${quiet.toFixed(4)}`);

  await page.bringToFront();
  const was = reelsOf(await state(page));
  check(/emulator/.test(await txt(page, "#read")), "Read and Clear say they are the emulator's now", await txt(page, "#read"));
  await press(page, "#read");
  await linkDone(page);
  check(JSON.stringify(reelsOf(await state(page))) === JSON.stringify(was) && /Read 2 reels/.test(await words(page)), "Read brings the same two reels back (names, slices, sizes)",
        `${JSON.stringify(reelsOf(await state(page)).map((r) => [r.name, r.slices, r.bytes]))} vs ${JSON.stringify(was.map((r) => [r.name, r.slices, r.bytes]))}`);

  await emu.bringToFront();
  await tap("btn", "PLAY"); await sleep(300);
  await page.bringToFront();
  await press(page, "#try-emu");
  await linkDone(page, 30000);
  const busy = await words(page);
  await emu.bringToFront();
  await tap("btn", "PLAY"); await sleep(300);
  check(/stop the FM-1 first/.test(busy), "loading while the emulator's sequencer plays: stop the FM-1 first", busy);

  await sleep(1500);                              // (the emulator keeps its data area in the browser as it changes)
  await emu.reload();
  await switchOn();
  await page.bringToFront();
  await page.evaluate(() => { for (const b of document.querySelectorAll('#reels [data-act="del"]')) b.click(); });
  await page.waitForFunction(() => window.reelsPage.state().reels.length === 0, null, { timeout: 5000 }).catch(() => {});
  await press(page, "#read");
  await linkDone(page, 30000);
  check(JSON.stringify(reelsOf(await state(page))) === JSON.stringify(was) && /Read 2 reels/.test(await words(page)), "the emulator reloaded still has the reels", await words(page));
  await press(page, "#clear-fm1");
  await linkDone(page);
  check(await saidSoon("REELS CLEARED"), "Clear: the emulator says REELS CLEARED", `${await said()}; ${await words(page)}`);
  await press(page, "#load");
  await page.waitForSelector("#link-ask", { state: "visible", timeout: 10000 }).catch(() => {});
  check(await page.locator("#link-ask").isVisible() && /the FM-1 goes quiet/.test(await txt(page, "#link-ask")) && await page.evaluate(() => window.fm1.begins === 0),
        "after loading into the emulator, the first load onto the FM-1 still warns first", await txt(page, "#link-ask"));
  check(errors.length === 0 && emuErrors.length === 0, "no errors on the page or the emulator", [...errors, ...emuErrors].join(" | "));
  await ctx.close();
}

// no emulator running: Try in the emulator opens one in a new tab, waits for it to be switched on, and loads there
{
  const { page, ctx, errors } = await open(1280, 1000, { midi: "refuse" });
  await twoReels(page);
  const popup = ctx.waitForEvent("page", { timeout: 10000 }).catch(() => null);
  await press(page, "#try-emu");
  const emu = await popup;
  let ok = false;
  if (emu) {
    await emu.waitForLoadState();
    const waiting = await words(page);
    await emu.click("#go");                      // (the person is in the emulator's tab now: the reels go in with nothing more pressed on the page)
    await page.waitForFunction(() => /Loaded 2 reels into the emulator/.test(document.querySelector("#link-status").textContent), null, { timeout: 30000 }).catch(() => {});
    ok = emu.url() === EMU && /new tab/.test(waiting) && /Loaded 2 reels into the emulator/.test(await words(page)) && !(await page.locator("#link-ask").isVisible());
    console.log(`     (${emu.url()}; "${waiting.trim()}")`);
    // back on the page, "Go to the emulator" brings that tab forward: the same tab, not loaded again, no second one
    await page.bringToFront();
    await emu.evaluate(() => { window.sameTab = 1; });
    const tabs = ctx.pages().length, offered = await page.locator("#go-emu").isVisible();
    await press(page, "#go-emu");
    await page.waitForTimeout(800);
    const front = await emu.evaluate(() => ({ same: window.sameTab === 1, seen: document.visibilityState, focus: document.hasFocus() }));
    // pressed again: the tab is addressed anew each time (the browser brings a tab forward only when its address changes)
    const at1 = emu.url();
    await page.bringToFront(); await press(page, "#go-emu"); await page.waitForTimeout(800);
    const at2 = emu.url(), still = await emu.evaluate(() => window.sameTab === 1);
    check(at1 !== at2 && still && ctx.pages().length === tabs, "Go to the emulator pressed a second time addresses the tab anew, still the same tab", `${at1} then ${at2}`);
    // the Reels page loaded again (it no longer holds the tab), reels loaded once more: the button is still offered,
    // and finds the tab this page opened before by its name: the same tab, no second emulator
    await page.reload();
    await settle(page, 2);
    await press(page, "#try-emu");
    await linkDone(page, 30000);
    const offered2 = await page.locator("#go-emu").isVisible(), at3 = emu.url();
    await press(page, "#go-emu"); await page.waitForTimeout(1000);
    const still2 = await emu.evaluate(() => window.sameTab === 1).catch(() => false);
    check(offered2 && ctx.pages().length === tabs && still2 && emu.url() !== at3, "after the Reels page is loaded again, Go to the emulator still finds the tab it opened before",
          `offered ${offered2}, ${ctx.pages().length} tabs (were ${tabs}), same ${still2}, ${at3} then ${emu.url()}; ${await words(page)}`);
    check(offered && ctx.pages().length === tabs && front.same, "after a load into the emulator, Go to the emulator shows its tab (the same one, not loaded again)",
          `offered ${offered}, ${ctx.pages().length} tabs (were ${tabs}), ${JSON.stringify(front)}`);
  }
  check(ok && errors.length === 0, "no emulator running: Try in the emulator opens ../emu/, waits for it to be switched on, and loads", `${await words(page)} ${errors.join(" | ")}`);
  await ctx.close();
}

// ---------------------------------------------------------------- the archive: archive.org stood in for by routes
// Nothing here reaches the network: every request is routed, archive.org's to the answers below, this computer's on,
// anything else stopped and counted. Fixtures: a search with two items marked public domain (one with a title that
// is HTML) and one that is not; WhyStudy1955_2's details (a film, a bigger film, a sound file and a transcript); its
// .vtt; its sound, 90 s with a 660 Hz tone where the transcript says "just look at those stars" (80 to 82 s) and a
// 220 Hz one at 30 s (where it says "stars" too); and two items whose only media is a film of 900 MB and of 120 MB.
const ARC = { id: "WhyStudy1955_2", title: "Why Study Science?", pd: "http://creativecommons.org/licenses/publicdomain/" };
const starsWav = wav("stars.wav", 24000, 1, 90, (t) => (t > 80 && t < 82 ? 0.5 * Math.sin(2 * Math.PI * 660 * t) : t > 30 && t < 31 ? 0.4 * Math.sin(2 * Math.PI * 220 * t) : 0));
const oggMade = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", starsWav, "-ac", "2", "-c:a", "vorbis", "-strict", "-2", `${WORK}/stars.ogg`]).status === 0;
const starsOgg = readFileSync(oggMade ? `${WORK}/stars.ogg` : starsWav);
const piece = readFileSync(wav("piece.wav", 24000, 1, 10, (t) => (t > 4 && t < 6 ? 0.5 * Math.sin(2 * Math.PI * 660 * t) : 0)));   // (a piece cut from it elsewhere)   // (no ffmpeg: the WAV's bytes under the .ogg name, which a browser decodes all the same)
console.log(`     (the archive's sound: ${oggMade ? "Ogg Vorbis from ffmpeg" : "a WAV named .ogg: no ffmpeg here"}, ${starsOgg.length} bytes)`);
const VTT = `WEBVTT

00:00:02.000 --> 00:00:04.000
Why study science?

00:00:29.800 --> 00:00:31.200
and all the <i>stars</i> of the sky

00:01:18.500 --> 00:01:19.800
Boy,

00:01:20.000 --> 00:01:22.000
just look at those stars.
`;
const SEARCH = {
  stars: [{ identifier: ARC.id, title: ARC.title, year: "1955", licenseurl: ARC.pd, description: "A boy learns the night sky.",
            shotlist: "CU telescope on a porch.\nLS night sky, the Stars over the ridge.\nMS boy pointing. " + "Pan across the yard. ".repeat(40) },
          { identifier: "Closed1950", title: "Not Free At All", year: "1950", licenseurl: "http://creativecommons.org/licenses/by/4.0/" },
          { identifier: "FireDrill1951", title: 'Fire <img src=x onerror="window.pwned=1"> Drill', date: "1951-01-01T00:00:00Z", licenseurl: "http://creativecommons.org/publicdomain/mark/1.0/",
            description: ['Children file out under <b onclick="window.pwned=2">a star</b> chart &amp; a <img src=x onerror="window.pwned=3"> bell.'] },
          { identifier: "Mixed1953", title: "Half Free", year: "1953", licenseurl: [ARC.pd, "http://creativecommons.org/licenses/by/4.0/"] }],
  big: [{ identifier: "BigFilm900", title: "A Very Long Film", year: "1949", licenseurl: ARC.pd },
        { identifier: "BigFilm120", title: "A Long Film", year: "1950", licenseurl: "http://creativecommons.org/publicdomain/zero/1.0/" },
        { identifier: "TwoHours1960", title: "Two Hours of Radio", year: "1960", licenseurl: ARC.pd },
        { identifier: "NoLength1961", title: "A Film of Unknown Length", year: "1961", licenseurl: ARC.pd }],
  slow: [{ identifier: "Slow1940", title: "An Answer Too Late", year: "1940", licenseurl: ARC.pd }],
};
const META = {
  [ARC.id]: { metadata: { identifier: ARC.id, title: ARC.title, year: "1955", licenseurl: ARC.pd, collection: ["prelinger"] }, files: [
    { name: `${ARC.id}.mp4`, format: "MPEG4", size: "81234567" }, { name: `${ARC.id}.ogv`, format: "Ogg Video", size: "31234567" },
    { name: `${ARC.id}.ogg`, format: "Ogg Vorbis", size: String(starsOgg.length) }, { name: `${ARC.id}.asr.vtt`, format: "Web Video Text Tracks", size: String(VTT.length) },
    { name: `${ARC.id}_meta.xml`, format: "Metadata", size: "1200" }] },
  BigFilm900: { metadata: { title: "A Very Long Film", year: "1949", licenseurl: ARC.pd }, files: [{ name: "BigFilm900.mp4", format: "MPEG4", size: "900000000" }] },
  BigFilm120: { metadata: { title: "A Long Film", year: "1950", licenseurl: "http://creativecommons.org/publicdomain/zero/1.0/" },
                files: [{ name: "BigFilm120.ogv", format: "Ogg Video", size: "120000000", length: "1250.0" }] },
  NoLength1961: { metadata: { title: "A Film of Unknown Length", year: "1961", licenseurl: ARC.pd }, files: [{ name: "NoLength1961.mp3", format: "VBR MP3", size: "45000000" }] },
  FireDrill1951: { metadata: { title: "Fire Drill", year: "1951", licenseurl: "http://creativecommons.org/publicdomain/mark/1.0/" }, files: [{ name: "FireDrill1951_meta.xml", size: "900" }] },
  TwoHours1960: { metadata: { title: "Two Hours of Radio", year: "1960", licenseurl: ARC.pd }, files: [{ name: "TwoHours1960.mp3", format: "VBR MP3", size: "43000000", length: "7230.4" }] },
  Closed1950: { metadata: { title: "Not Free At All", licenseurl: "http://creativecommons.org/licenses/by/4.0/" }, files: [{ name: "Closed1950.mp3", size: "1000" }] },
};
// the routes, on a context: what was asked is in the log; arc.sound says how the sound file is answered ("ok", "fail",
// "junk": not sound, "slow": after `slowMs`)
async function archive(ctx, arc) {
  arc.log = []; arc.other = []; arc.refused = [];
  await ctx.addCookies([{ name: "who", value: "someone", domain: "archive.org", path: "/" }]);   // (credentials "omit": never sent)
  ctx.on("request", (r) => { const u = new globalThis.URL(r.url()); if (u.hostname !== "127.0.0.1" && u.hostname !== "archive.org") arc.other.push(r.url()); });
  await ctx.route("**/*", async (route, req) => {
    const u = new globalThis.URL(req.url());
    if (u.hostname === "127.0.0.1") return route.continue();
    if (u.hostname !== "archive.org") return route.abort();
    arc.log.push({ url: req.url(), headers: await req.allHeaders() });
    const cors = { "access-control-allow-origin": "*" };
    const send = (body, contentType = "application/json", status = 200) => route.fulfill({ status, contentType, headers: cors, body });
    if (u.pathname === "/advancedsearch.php") {
      const q = u.searchParams.get("q") || "", docs = /slow/.test(q) ? SEARCH.slow : /big/.test(q) ? SEARCH.big : /stars/.test(q) ? SEARCH.stars : [];
      if (/slow/.test(q)) await new Promise((ok) => setTimeout(ok, 1500));
      return send(JSON.stringify({ responseHeader: { status: 0 }, response: { numFound: docs.length, start: 0, docs } }));
    }
    const m = u.pathname.match(/^\/metadata\/([^/]+)$/);
    if (m) return send(JSON.stringify(META[decodeURIComponent(m[1])] || {}));
    if (u.pathname === `/cors/${ARC.id}/${ARC.id}.asr.vtt`) return send(VTT, "text/vtt");
    if (u.pathname === `/cors/${ARC.id}/${ARC.id}.ogg`) {
      if (arc.sound === "fail") { arc.refused.push(req.url()); return send("busy", "text/plain", 503); }
      if (arc.sound === "junk") return send(Buffer.from("not sound at all ".repeat(500)), "audio/ogg");
      if (arc.sound === "slow") await new Promise((ok) => setTimeout(ok, arc.slowMs || 4000));
      return send(starsOgg, "audio/ogg").catch(() => {});   // (stopped by the page meanwhile)
    }
    arc.refused.push(req.url());
    return send("no such file", "text/plain", 404);
  });
}
const fillIn = (page, sel, v) => page.fill(sel, v, { timeout: 5000 }).catch(() => {});   // (not there: its check fails, the rest runs)
const arcOpen = async (w = 1280, h = 1000, sound = "ok") => {
  const arc = { sound };
  const o = await open(w, h, { midi: "refuse" }, (ctx) => archive(ctx, arc));
  // (the browser logs each refused request: those this test refused on purpose are not faults)
  o.real = () => o.errors.filter((e) => !arc.refused.some((u) => e.endsWith(" " + u)));
  return { ...o, arc };
};
async function arcSearch(page, words, wide = false) {
  await fillIn(page, "#arc-words", words);
  if (wide) await page.check("#arc-wide", { timeout: 5000 }).catch(() => {});
  await press(page, "#arc-search");
  await page.waitForFunction(() => document.querySelectorAll("#arc-results li").length > 0 || /nothing/i.test(document.getElementById("arc-status")?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
}
async function arcItem(page, title) {
  await page.locator("#arc-results button", { hasText: title }).first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => { const i = document.getElementById("arc-item"); return i && !i.hidden && document.getElementById("arc-media").textContent; }, null, { timeout: 10000 }).catch(() => {});
}
const arcSoundIn = (page, ms = 20000) => page.waitForFunction(() => /is in/.test(document.getElementById("arc-media")?.textContent || "") || document.getElementById("arc-alert")?.textContent, null, { timeout: ms }).catch(() => {});
const arcStarsPicked = async (page) => {
  await fillIn(page, "#arc-find", "stars");
  await page.locator("#arc-cues button:visible", { hasText: "those stars" }).first().click({ timeout: 5000 }).catch(() => {});
};
// the frequency of a rendered sound: its zero crossings where it sounds
function hz(x, rate = 44117.6) {
  let a = x.findIndex((v) => Math.abs(v) > 0.1), b = x.length - 1;
  while (b > 0 && Math.abs(x[b]) <= 0.1) b--;
  if (a < 0 || b <= a) return 0;
  let n = 0;
  for (let i = a + 1; i <= b; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++;
  return n / 2 / ((b - a) / rate);
}

{
  const { page, ctx, errors, real, arc } = await arcOpen();
  page.on("dialog", (d) => d.accept());
  check(arc.log.length === 0, "the archive: nothing is asked of archive.org until the person searches", arc.log.map((l) => l.url).join(" "));
  check(await page.locator("#archive").isVisible().catch(() => false) && /public domain/i.test(await txt(page, "#archive")),
        "the archive's search is on the page, and says only items marked public domain are offered", (await txt(page, "#archive .hint")).trim());
  await arcSearch(page, "stars");
  const results = await page.locator("#arc-results li").allTextContents();
  check(results.length === 2 && results.some((t) => t.includes(ARC.title) && t.includes("1955") && /public domain/i.test(t)) && !results.some((t) => /Not Free|Half Free/.test(t)),
        "a search lists only the items marked public domain, with title, year and licence (not one whose licences are free and not free)", JSON.stringify(results));
  {
    const lic = await page.evaluate(async () => {
      const a = await import("./archive.js"), r = {};
      for (const u of ["https://creativecommons.org/licenses/by/4.0/?publicdomain", "https://example.org/creativecommons.org/publicdomain/zero/",
                       "HTTP://CreativeCommons.org/publicdomain/zero/1.0/", "http://creativecommons.org/publicdomain/zero/1.0/",
                       "https://creativecommons.org/publicdomain/mark/1.0/", "http://creativecommons.org/licenses/publicdomain/"]) r[u] = a.isFree(u);
      r.cc0 = a.licenceWord("https://creativecommons.org/publicdomain/zero");
      try { await a.item("Closed1950"); r.closed = "opened"; } catch (e) { r.closed = e.why; }
      return r;
    });
    const v = Object.values(lic);
    check(JSON.stringify(v.slice(0, 6)) === "[false,false,false,true,true,true]" && lic.cc0 === "CC0" && lic.closed === "licence",
          "the licence check: a CC BY with \"publicdomain\" in its query, another host's path, an upper-case address are not free; CC0 is named CC0; an item not free opened by its id is refused",
          JSON.stringify(lic));
  }
  // a second search while the first is under way: the first is dropped, the second's results are the ones shown
  await fillIn(page, "#arc-words", "slow");
  await press(page, "#arc-search");
  await page.waitForTimeout(100);
  await arcSearch(page, "stars");
  await page.waitForTimeout(2000);
  const again = await page.locator("#arc-results li").allTextContents();
  check(again.length === 2 && !again.some((t) => /Too Late/.test(t)) && /2 items/.test(await txt(page, "#arc-status")),
        "a search made while another is under way: the first is dropped, the second's results shown", `${JSON.stringify(again)} | ${await txt(page, "#arc-status")}`);
  check(results.some((t) => t.includes('<img src=x onerror="window.pwned=1">')) && await page.evaluate(() => !window.pwned && !document.querySelector("#arc-results img")),
        "a title that is HTML is shown as its text, never run", JSON.stringify(results));
  const sent = arc.log.find((l) => l.url.includes("advancedsearch"));
  const params = sent ? [...new globalThis.URL(sent.url).searchParams.keys()] : [];
  check(sent && /collection:prelinger/.test(new globalThis.URL(sent.url).searchParams.get("q")) && /licenseurl/.test(new globalThis.URL(sent.url).searchParams.get("q")) &&
        params.every((k) => ["q", "fl[]", "rows", "page", "output", "sort[]"].includes(k)),
        "the search asks for the Prelinger Archives, public domain or CC0, and sends nothing but the words and the fields", sent ? decodeURIComponent(sent.url) : "no search");
  {
    // the words are looked for in what describes an item (not in everything archive.org holds about it: its visitors'
    // reviews say "five stars" of a film about posture), and each result shows where they are
    const q = sent ? new globalThis.URL(sent.url).searchParams.get("q") : "";
    const named = ["title", "subject", "description", "creator", "shotlist"];
    check(named.every((f) => q.includes(`${f}:("stars" OR "star")`)) && !/(^|[\s(])stars/.test(q) && !/review/i.test(q),
          "the search looks for the word, and its singular, in the title, subjects, description, maker and shot list only: never as a bare word, which archive.org also finds in reviews", q);
    check(sent && new globalThis.URL(sent.url).searchParams.get("sort[]") === "downloads desc", "the results come in one steady order: the most fetched first", sent ? decodeURIComponent(sent.url) : "");
    const near = await page.evaluate(() => [...document.querySelectorAll("#arc-results li")].map((li) => {
      const n = li.querySelector(".near"); return n ? { text: n.textContent, marked: [...n.querySelectorAll("mark")].map((m) => m.textContent) } : null; }));
    check(near[0] && /^Shot list: …?.*night sky, the Stars over the ridge/.test(near[0].text) && near[0].marked.join() === "Stars" && near[0].text.length < 220 && !near[0].text.includes("\n"),
          "a result whose title lacks the word shows the line of its shot list that has it, the word marked, cut short", JSON.stringify(near[0]));
    check(near[1] && /^Description: .*under a star chart & a bell\./.test(near[1].text) && near[1].marked.join() === "star" && await page.evaluate(() => !window.pwned && !document.querySelector("#arc-results img, #arc-results b")),
          "a description that is HTML is shown as its words, its tags gone and never run; the singular is marked too", JSON.stringify(near[1]));
    const qs = await page.evaluate(async () => { const a = await import("./archive.js"); return [a.query("night  STARS"), a.query("don't -sci-fi- AND \"y\""), a.query("glass", true), a.query(" - ' ")]; });
    check(/^\(title:\("night" OR "nights"\) OR .*shotlist:\("night" OR "nights"\)\) AND \(title:\("STARS" OR "STAR"\) OR .*\) AND collection:prelinger AND /.test(qs[0]),
          "two words: each must be in one of those fields, in any order", qs[0]);
    check(qs[1].includes(`title:("don't" OR "don'ts")`) && qs[1].includes(`title:("sci-fi" OR "sci-fis")`) && qs[1].includes(`title:("AND" OR "ANDs")`) && qs[1].includes(`title:("y" OR "ys")`) && !/ -|- /.test(qs[1]),
          "words with an apostrophe or a hyphen stay whole; a loose hyphen, a quote, or AND typed as a word cannot change the question", qs[1]);
    check(qs[2].includes(`title:("glass" OR "glasses")`) && /mediatype:\(movies OR audio\)/.test(qs[2]) && qs[3] === "", "a word ending in s is looked for with -es too; no words, no question", JSON.stringify([qs[2], qs[3]]));
    check(/titles?.*descri/i.test(await txt(page, "#archive .hint")) && /not .*(said|spoken)/i.test(await txt(page, "#archive .hint")),
          "the page says what the search reads: titles and descriptions, not what is said", (await txt(page, "#archive .hint")).trim());
  }

  await arcItem(page, ARC.title);
  const media = await txt(page, "#arc-media");
  check(media.includes(`${ARC.id}.ogg`) && /\d+\sKB/.test(media) && await page.locator("#arc-fetch").isVisible(),
        "an item: its smallest sound file (the .ogg, not the films) and its size, before anything is fetched", media);
  check(!arc.log.some((l) => l.url.includes(".ogg")), "nothing of the sound is fetched until the person asks");
  await page.waitForFunction(() => document.querySelectorAll("#arc-cues li").length > 0, null, { timeout: 10000 }).catch(() => {});
  await fillIn(page, "#arc-find", "stars");
  const shown = await page.locator("#arc-cues li:visible").allTextContents();
  check(shown.length === 2 && shown.every((t) => /stars/i.test(t)) && shown.some((t) => /1:20/.test(t)),
        "its transcript: a word searched for shows the passages that say it, with their times", JSON.stringify(shown));
  await arcStarsPicked(page);
  await press(page, "#arc-fetch");
  await arcSoundIn(page);
  check(/is in/.test(await txt(page, "#arc-media")) && !(await page.locator("#arc-make").isDisabled()),
        "the sound fetched (through /cors/), and a reel of the passage offered", `${await txt(page, "#arc-media")} | ${await txt(page, "#arc-alert")}`);
  const got = arc.log.find((l) => l.url.includes(".ogg"));
  check(got && got.url === `https://archive.org/cors/${ARC.id}/${ARC.id}.ogg`, "fetched from https://archive.org/cors/ID/FILE", got && got.url);
  await press(page, "#arc-make");
  await settle(page, 1).catch(() => {});
  let s = await state(page);
  const r = s.reels[0] || {};
  const sound = await page.evaluate(() => Array.from(window.reelsPage.render(Math.round(44117.6 * 3), { reel: 0 }) || []));
  const f = hz(sound);
  check(r.source && r.source.id === ARC.id && r.length > 9 && r.length < 15 && r.t1 - r.t0 > 2 && r.t1 - r.t0 < 3.5 && f > 600 && f < 720,
        "a reel of \"just look at those stars\": about that passage (its tone, 660 Hz), with a few seconds kept around it, not the whole 90 s",
        `kept ${r.length?.toFixed(2)} s, trim ${r.t0?.toFixed(2)}..${r.t1?.toFixed(2)}, ${f.toFixed(0)} Hz, ${JSON.stringify(r.source)}`);
  const want = { id: ARC.id, title: `${ARC.title} (1955)`, licence: ARC.pd, url: `https://archive.org/details/${ARC.id}` };
  check(JSON.stringify(s.sources) === JSON.stringify([want]) && await page.locator("#sources").isVisible() &&
        (await page.locator("#source-list a").first().getAttribute("href", { timeout: 2000 }).catch(() => null)) === want.url && (await txt(page, "#source-list")).includes(ARC.title),
        "the reel records its source {id, title, licence, url}, and the sources list shows it", JSON.stringify(s.sources));
  const credits = await page.evaluate(() => (window.reelsPage.credits ? window.reelsPage.credits() : ""));
  await press(page, "#copy-credits");
  await page.waitForFunction(() => document.getElementById("credits-said")?.textContent, null, { timeout: 3000 }).catch(() => {});
  check(credits.includes(`${ARC.title} (1955)`) && /public domain/i.test(credits) && credits.includes(want.url) && (await txt(page, "#credits-said")).length > 0,
        "the sources can be copied as plain text for crediting", JSON.stringify(credits) + " | " + await txt(page, "#credits-said"));
  // another passage of the same item: no second fetch
  await fillIn(page, "#arc-find", "science");
  await page.locator("#arc-cues button:visible").first().click({ timeout: 5000 }).catch(() => {});
  await press(page, "#arc-make");
  await settle(page, 2).catch(() => {});
  s = await state(page);
  check(s.reels.length === 2 && arc.log.filter((l) => l.url.includes(".ogg")).length === 1 && JSON.stringify(s.sources) === JSON.stringify([want]),
        "a second passage of the same item: made from the sound already in, one source in the list", `${arc.log.filter((l) => l.url.includes(".ogg")).length} fetches; ${(s.sources || []).length} sources`);
  const held = (await state(page)).archive?.held;
  await page.click("#arc-back", { timeout: 5000 }).catch(() => {});
  const after = (await state(page)).archive?.held;
  check(held > 80 && held < 100 && after === 0, "the decoded sound is held while its item is open (90 s here), and let go once it is left", `${held} -> ${after}`);

  // kept across a reload, and in a reels file
  await page.waitForFunction(() => window.reelsPage.state().saved, null, { timeout: 10000 }).catch(() => {});
  await page.reload();
  await settle(page, 2).catch(() => {});
  s = await state(page);
  check(JSON.stringify(s.sources) === JSON.stringify([want]) && s.reels.every((x) => x.source && x.source.id === ARC.id) && await page.locator("#sources").isVisible(),
        "the sources survive a reload", JSON.stringify(s.sources));
  const dl = page.waitForEvent("download", { timeout: 5000 }).catch(() => null);
  await press(page, "#save-file");
  const file = await dl;
  const saved = `${WORK}/sources.bloomreels`;
  if (file) await file.saveAs(saved);
  const all = arc.log.map((l) => l.headers);
  check(arc.other.length === 0 && all.length > 0 && all.every((h) => !h.cookie && !h.referer && !Object.keys(h).some((k) => /^x-/i.test(k))),
        "every request went to archive.org or this computer; none to archive.org carried a cookie, a referrer or a header of the page's",
        `${arc.other.join(" ")} ${JSON.stringify(all[0] || {})}`);
  check(real().length === 0, "no errors while searching, fetching and making reels from the archive", real().join(" | "));
  await ctx.close();
  {
    const o = await open();
    o.page.on("dialog", (d) => d.accept());
    if (file) await o.page.setInputFiles("#open-file", saved);
    await settle(o.page, 2).catch(() => {});
    const t = await state(o.page);
    check(file && JSON.stringify(t.sources) === JSON.stringify([want]), "the sources survive Save to a file and Open a file", JSON.stringify(t.sources));
    await o.page.setInputFiles("#open-file", reelsFile("badsource.bloomreels", [
      { name: "ELSEWHERE", source: { id: "x1", title: "Elsewhere", licence: ARC.pd, url: "https://example.com/details/x1" } },
      { name: "LONG", source: { id: ARC.id, title: "T".repeat(5000), licence: ARC.pd, url: want.url } },
      { name: "NOT FREE", source: { id: ARC.id, title: "x", licence: "http://creativecommons.org/licenses/by/4.0/", url: want.url } },
      { name: "GOOD", source: want }, { name: "LINES", source: { ...want, title: "Line one\nLine two\u0007" } }]));
    await o.page.waitForFunction(() => window.reelsPage.state().reels.length === 5 && window.reelsPage.state().ready, null, { timeout: 10000 }).catch(() => {});
    const u = await state(o.page), note = await txt(o.page, "#note"), cr = await o.page.evaluate(() => window.reelsPage.credits());
    check(JSON.stringify(u.reels.map((x) => !!x.source)) === "[false,false,false,true,true]" && /ELSEWHERE \(its source\)/.test(note) && /NOT FREE \(its source\)/.test(note) &&
          u.reels[4].source.title === "Line one Line two" && !/[\u0000-\u0009\u000b-\u001f]/.test(cr) && cr.split("\n").length === 3,
          "a reels file with a source that is not an archive.org link, too long, or not free: that source dropped, and said; a title with line breaks in it: one line",
          `${JSON.stringify(u.sources)}; "${note}"; ${JSON.stringify(cr)}`);
    await o.ctx.close();
  }
}

// a fetch that fails, a sound the browser cannot read, a fetch stopped: words and the way round
for (const [sound, what] of [["fail", "a fetch that fails"], ["junk", "a sound the browser cannot read"]]) {
  const { page, ctx, real } = await arcOpen(1280, 1000, sound);
  await arcSearch(page, "stars");
  await arcItem(page, ARC.title);
  await press(page, "#arc-fetch");
  await arcSoundIn(page);
  const alert = await txt(page, "#arc-alert"), href = await page.locator("#arc-alert a").getAttribute("href", { timeout: 2000 }).catch(() => null);
  check(/download it, then drop the file here/i.test(alert) && href === `https://archive.org/details/${ARC.id}` && (await state(page)).reels.length === 0 && real().length === 0,
        `${what}: said in words, with the item's page and "download it, then drop the file here"`, `${alert} | ${href} | ${real().join(" | ")}`);
  // the file downloaded by hand: dropped on the page (by its name), or chosen from the item (a phone has no drop
  // area in view); either way its sound is the item's, and the passage chosen by its words becomes the reel
  const file = { name: `${ARC.id}.ogg`, mimeType: "audio/ogg", buffer: starsOgg };
  if (sound === "junk") await page.setInputFiles("#file", file);
  else await page.setInputFiles("#arc-alert input[type=file]", file, { timeout: 5000 }).catch(() => {});
  await arcSoundIn(page);
  const inBefore = (await state(page)).reels.length;
  await arcStarsPicked(page);
  await press(page, "#arc-make");
  await settle(page, 1).catch(() => {});
  {
    const s = await state(page), r = s.reels[0] || {};
    const f = hz(await page.evaluate(() => Array.from(window.reelsPage.render(Math.round(44117.6 * 3), { reel: 0 }) || [])));
    check(inBefore === 0 && r.source && r.source.id === ARC.id && r.t1 - r.t0 > 2 && r.t1 - r.t0 < 3.5 && f > 600 && f < 720,
          `then the file by hand (${sound === "junk" ? "dropped on the page" : "chosen from the item"}): the chosen passage becomes the reel, with its source`,
          `${inBefore} reels before; trim ${r.t0?.toFixed(2)}..${r.t1?.toFixed(2)}, ${f.toFixed(0)} Hz, ${JSON.stringify(r.source)}; ${await txt(page, "#arc-alert")}`);
  }
  if (sound === "junk") {                         // another item opened: a file of that name is just a file now
    await page.click("#arc-back", { timeout: 5000 }).catch(() => {});
    await arcItem(page, "Fire");
    await page.setInputFiles("#file", file);
    await settle(page, 2).catch(() => {});
    const s = await state(page);
    check(s.reels.length === 2 && !s.reels[1].source, "once another item is open, a file of the first item's name is taken as any file, with no source", JSON.stringify(s.reels.map((x) => x.source)));
  }
  await ctx.close();
}
{
  const { page, ctx, real, arc } = await arcOpen(1280, 1000, "slow");
  await arcSearch(page, "stars");
  await arcItem(page, ARC.title);
  await press(page, "#arc-fetch");
  await page.waitForSelector("#arc-stop", { state: "visible", timeout: 3000 }).catch(() => {});
  const during = await txt(page, "#arc-media");
  await press(page, "#arc-stop");
  await page.waitForFunction(() => /stopped/i.test(document.getElementById("arc-said")?.textContent + document.getElementById("arc-alert")?.textContent), null, { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(arc.slowMs || 4000);
  const words = (await txt(page, "#arc-said")) + (await txt(page, "#arc-alert"));
  check(/stopped/i.test(words) && (await state(page)).reels.length === 0 && await page.locator("#arc-fetch").isVisible() && real().length === 0,
        "a fetch under way can be stopped: said so, nothing made, it can be fetched again", `"${during}" -> "${words}"`);
  await ctx.close();
}
// too big: offered with its size and a warning, never fetched by itself (Review Focus 5)
{
  const { page, ctx, real, arc } = await arcOpen();
  await arcSearch(page, "big", true);
  const sent = arc.log.find((l) => l.url.includes("advancedsearch"));
  check(sent && /mediatype/.test(new globalThis.URL(sent.url).searchParams.get("q")) && !/prelinger/.test(new globalThis.URL(sent.url).searchParams.get("q")),
        "the box widens the search to all of archive.org's films and sound", sent && decodeURIComponent(sent.url));
  await arcItem(page, "A Very Long Film");
  const big = (await txt(page, "#arc-media")) + " " + (await txt(page, "#arc-warn"));
  const link = await page.locator("#arc-warn a").getAttribute("href", { timeout: 2000 }).catch(() => null);
  check(/900\sMB/.test(big) && /too big/i.test(big) && /cut the part you want/i.test(big) && link === "https://archive.org/details/BigFilm900" &&
        !(await page.locator("#arc-fetch").isVisible()) && await page.locator("#arc-warn input[type=file]").count() === 1,
        "a film of 900 MB: its size, too big to fetch or open here, its page, cut the part you want and choose that", big);
  await page.setInputFiles("#arc-warn input[type=file]", { name: "my-cut.ogg", mimeType: "audio/ogg", buffer: starsOgg }, { timeout: 5000 }).catch(() => {});
  await arcSoundIn(page);
  await press(page, "#arc-make");
  await settle(page, 1).catch(() => {});
  {
    const s = await state(page);
    check(s.reels.length === 1 && s.reels[0].source && s.reels[0].source.id === "BigFilm900" && s.reels[0].source.title === "A Very Long Film (1949)",
          "a piece of it cut elsewhere and chosen there: its reel records the item as its source", JSON.stringify(s.sources));
  }
  await page.click("#arc-back", { timeout: 5000 }).catch(() => {});
  await arcItem(page, "A Long Film");
  const mid = (await txt(page, "#arc-media")) + " " + (await txt(page, "#arc-warn")), btn = await txt(page, "#arc-fetch");
  check(/120\sMB/.test(mid) && (await page.locator("#arc-warn").isVisible()) && /anyway/i.test(btn) && /CC0/.test(await txt(page, "#arc-meta")),
        "a film of 120 MB: a warning, and fetched only if the person asks again", `${mid} | ${btn}`);
  await page.click("#arc-back", { timeout: 5000 }).catch(() => {});
  await arcItem(page, "Two Hours");
  const long = (await txt(page, "#arc-media")) + " " + (await txt(page, "#arc-warn"));
  check(/2:00:30/.test(long) && /30 minutes/.test(long) && !(await page.locator("#arc-fetch").isVisible()) && await page.locator("#arc-warn input[type=file]").count() === 1,
        "an item two hours long (43 MB): its length, longer than this page opens (30 minutes), not offered to fetch", long);
  await page.click("#arc-back", { timeout: 5000 }).catch(() => {});
  await arcItem(page, "Unknown Length");
  const unknown = (await txt(page, "#arc-media")) + " " + (await txt(page, "#arc-warn"));
  check(/45\sMB/.test(unknown) && /length is not given/.test(unknown) && /30\sMB/.test(unknown) && /not a promise/.test(unknown) &&
        !(await page.locator("#arc-fetch").isVisible()) && await page.locator("#arc-warn input[type=file]").count() === 1,
        "an item of 45 MB whose length is not given: not opened whole (30 MB at most then, a limit on what the page tries), cut a piece", unknown);
  await page.waitForTimeout(500);
  check(!arc.log.some((l) => /\/cors\/(BigFilm|TwoHours|NoLength)/.test(l.url)) && real().length === 0, "neither big film nor the long items were fetched", arc.log.map((l) => l.url).join(" "));
  await ctx.close();
}
// a piece cut from the film elsewhere, chosen for an item with a transcript: the words cannot be lined up with it, so
// it is a reel as it is, trimmed by ear, named from the item's title, its source kept; a file brought by hand over the
// decode cap (made small here), or a WAV whose header says more than 30 minutes, is not opened whole; and a file
// dropped while a fetch is still coming takes its place, the fetch saying nothing after it
{
  const { page, ctx, real, arc } = await arcOpen(1280, 1000, "fail");
  await arcSearch(page, "stars");
  await arcItem(page, ARC.title);
  await page.waitForFunction(() => document.querySelectorAll("#arc-cues li").length > 0, null, { timeout: 10000 }).catch(() => {});
  await press(page, "#arc-fetch");
  await arcSoundIn(page);
  await page.setInputFiles("#arc-alert input[type=file]", { name: "piece.wav", mimeType: "audio/wav", buffer: piece }, { timeout: 5000 }).catch(() => {});
  await settle(page, 1).catch(() => {});
  {
    const s = await state(page), r = s.reels[0] || {}, said = await txt(page, "#arc-said") + " " + await txt(page, "#arc-alert");
    check(s.reels.length === 1 && r.source && r.source.id === ARC.id && r.name === "WHY STUDY" && Math.abs(r.length - 10) < 0.1 && /cannot be lined up/.test(said) &&
          !/choose a passage/i.test(said) && (s.archive || {}).held === 0,
          "a shorter piece by hand for an item with words: no cues for it, a reel as it is (trimmed by ear), named from the title, its source kept",
          `${r.name}, ${r.length?.toFixed(2)} s, ${JSON.stringify(r.source)}; "${said}"; held ${(s.archive || {}).held}`);
  }
  await page.evaluate(() => { window.reelsArchiveCaps = { decode: 50000 }; });   // (its 76 KB with no length given: over it)
  await page.click("#arc-back", { timeout: 5000 }).catch(() => {});
  await arcItem(page, ARC.title);
  const capped = await txt(page, "#arc-warn");
  await page.setInputFiles("#arc-warn input[type=file]", { name: `${ARC.id}.ogg`, mimeType: "audio/ogg", buffer: starsOgg }, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1500);
  {
    const said = await txt(page, "#arc-said") + " " + await txt(page, "#arc-alert");
    check(/length is not given/.test(capped) && !(await page.locator("#arc-fetch").isVisible()) && /cut/i.test(said) && /not a promise/.test(said) &&
          ((await state(page)).archive || {}).held === 0 && (await state(page)).reels.length === 1,
          "over the cap for a whole decode (made small here): not fetched when no length is given, and a file by hand that big not opened", `${capped} | ${said}`);
  }
  await page.evaluate(() => { window.reelsArchiveCaps = {}; });
  await page.click("#arc-back", { timeout: 5000 }).catch(() => {});
  await arcItem(page, ARC.title);
  await press(page, "#arc-fetch");
  await arcSoundIn(page);
  await page.setInputFiles("#arc-alert input[type=file]", silent40, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1500);
  {
    const said = await txt(page, "#arc-said") + " " + await txt(page, "#arc-alert");
    check(/40:00|longer than/.test(said) && ((await state(page)).archive || {}).held === 0, "a WAV by hand whose header says 40 minutes: refused before it is decoded", said);
  }
  // a fetch under way, then the item's own file dropped: the file's sound is the one held, the fetch says nothing after
  arc.sound = "slow"; arc.slowMs = 2500;
  await press(page, "#arc-fetch");
  await page.waitForTimeout(300);
  await page.setInputFiles("#file", { name: `${ARC.id}.ogg`, mimeType: "audio/ogg", buffer: starsOgg });
  await page.waitForTimeout(4000);
  {
    const s = await state(page), said = await txt(page, "#arc-said") + " " + await txt(page, "#arc-alert");
    check((s.archive || {}).from === `${ARC.id}.ogg` && (s.archive || {}).held > 80 && /from WhyStudy1955_2\.ogg: choose a passage/.test(said) && !/Stopped/.test(said) && real().length === 0,
          "a file dropped while a fetch is coming: the file's sound is held, and the stopped fetch prints nothing over it", `${JSON.stringify(s.archive)}; "${said}"; ${real().join(" | ")}`);
  }
  await ctx.close();
}

// a size that lies (the file is bigger than the item says, and than the page takes) and details too long: refused
// on the way, with the caps made small for the test (window.reelsArchiveCaps)
{
  const { page, ctx, real } = await arcOpen();
  await arcSearch(page, "stars");
  await arcItem(page, ARC.title);
  await page.evaluate(() => { window.reelsArchiveCaps = { media: 50000 }; });
  await press(page, "#arc-fetch");
  await arcSoundIn(page);
  const said = await txt(page, "#arc-alert");
  const json = await page.evaluate(async () => {
    window.reelsArchiveCaps = { json: 300 };
    const a = await import("./archive.js");
    try { await a.item("WhyStudy1955_2"); return "read"; } catch (e) { return e.why + ": " + e.message; }
  });
  check(/too big/i.test(said) && !/is in/.test(await txt(page, "#arc-media")) && (await state(page)).reels.length === 0 && /^odd: .*too much/.test(json) && real().length === 0,
        "a file bigger than the page takes, whatever size it was said to be, is refused on the way; so are details too long", `${said} | ${json}`);
  await ctx.close();
}

// how the archive looks, at 1280 and 390: results, an item with its words and a word found, a fetch under way, too big,
// a failed fetch, the sources
for (const w of [1280, 390]) {
  const shot = (page, name) => page.locator("#archive").screenshot({ path: `${SHOTS}/archive-w${w}-${name}.png` }).catch(() => {});
  {
    const { page, ctx, arc } = await arcOpen(w, 900, "slow");
    arc.slowMs = 2500;
    await arcSearch(page, "stars");
    await shot(page, "results");
    await arcItem(page, ARC.title);
    await page.waitForFunction(() => document.querySelectorAll("#arc-cues li").length > 0, null, { timeout: 10000 }).catch(() => {});
    await arcStarsPicked(page);
    await shot(page, "item");
    await press(page, "#arc-fetch");
    await page.waitForSelector("#arc-stop", { state: "visible", timeout: 3000 }).catch(() => {});
    await shot(page, "fetching");
    await arcSoundIn(page);
    await press(page, "#arc-make");
    await settle(page, 1).catch(() => {});
    await page.locator("#tape").screenshot({ path: `${SHOTS}/archive-w${w}-sources.png` });
    if (w > 900) await page.screenshot({ path: `${SHOTS}/archive-w${w}-page.png`, fullPage: true });
    else {                                        // (a phone's whole page, captured at once, loses its lower half: in two views)
      await page.locator("#arc-cues").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/archive-w${w}-page.png` });
      await page.locator("#tape").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/archive-w${w}-page2.png` });
    }
    await ctx.close();
  }
  {
    const { page, ctx } = await arcOpen(w, 900, "fail");
    await arcSearch(page, "stars");
    await arcItem(page, ARC.title);
    await press(page, "#arc-fetch");
    await arcSoundIn(page);
    await shot(page, "failed");
    await ctx.close();
  }
  {
    const { page, ctx } = await arcOpen(w, 900);
    await arcSearch(page, "big", true);
    await arcItem(page, "A Very Long Film");
    await shot(page, "toobig");
    await page.click("#arc-back", { timeout: 5000 }).catch(() => {});
    await arcItem(page, "A Long Film");
    await shot(page, "big");
    await ctx.close();
  }
}

// how the loading looks: found (asking first), loading, loaded, refused, no Web MIDI; at 1280 and 390
for (const w of [1280, 390]) {
  const { page, ctx } = await open(w, 900, { midi: "fm1", room: 155432, ms: 300 });
  await twoReels(page);
  await press(page, "#load");
  await page.waitForSelector("#link-ask", { state: "visible", timeout: 10000 }).catch(() => {});
  await page.locator("#tape").screenshot({ path: `${SHOTS}/link-w${w}-found.png` });
  await page.evaluate(() => { window.fm1.slowMs = 25; });
  await press(page, "#link-go");
  await page.waitForFunction(() => document.getElementById("link-progress").value > 0.3, null, { timeout: 10000 }).catch(() => {});
  await page.locator("#tape").screenshot({ path: `${SHOTS}/link-w${w}-loading.png` });
  await linkDone(page, 30000);
  await page.locator("#tape").screenshot({ path: `${SHOTS}/link-w${w}-loaded.png` });
  await page.evaluate(() => { window.fm1.slowMs = 0; window.fm1.refuse = true; });
  await press(page, "#load");
  await linkDone(page);
  await page.locator("#tape").screenshot({ path: `${SHOTS}/link-w${w}-refused.png` });
  await ctx.close();
  const none = await open(w, 900, { midi: "none" });
  await twoReels(none.page);
  await none.page.locator("#tape").screenshot({ path: `${SHOTS}/link-w${w}-nomidi.png` });
  await none.ctx.close();
}

// ---------------------------------------------------------------- how it looks: empty, two reels, over, at three widths
for (const w of [1280, 820, 390]) {
  const { page, ctx } = await open(w, 900);
  await page.screenshot({ path: `${SHOTS}/w${w}-empty.png`, fullPage: true });
  await page.evaluate(async () => {
    const make = (sec, f) => Float32Array.from({ length: Math.round(48000 * sec) }, (_, i) => f(i / 48000));
    const word = (t, a, b) => (t > a && t < b ? Math.sin(Math.PI * (t - a) / (b - a)) : 0);
    await window.reelsPage.addAudio(make(2.4, (t) => [0.1, 0.8, 1.5].reduce((s, a) => s + word(t, a, a + 0.5), 0) * Math.sin(2 * Math.PI * 220 * t * (1 + 0.3 * t))), 48000, "hello.wav");
    await window.reelsPage.addAudio(make(3.1, (t) => word(t, 0.05, 3) * (Math.sin(2 * Math.PI * 110 * t) * 0.5 + 0.3 * Math.sin(2 * Math.PI * 1650 * t) * Math.sin(2 * Math.PI * 3 * t))), 48000, "drone-low.wav");
  });
  await settle(page, 2);
  await page.screenshot({ path: `${SHOTS}/w${w}-two.png`, fullPage: true });
  await page.evaluate(async () => {
    let s = 7;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff - 1);
    await window.reelsPage.addAudio(Float32Array.from({ length: 48000 * 20 }, (_, i) => 0.5 * rnd() * Math.abs(Math.sin(i / 48000 * 2))), 48000, "rain.wav");
  });
  await settle(page, 3);
  await page.screenshot({ path: `${SHOTS}/w${w}-over.png`, fullPage: true });
  await ctx.close();
}

await browser.close();
console.log(fails ? `FAIL reels_page: ${fails} failed` : "ok   reels_page");
process.exit(fails ? 1 : 0);
