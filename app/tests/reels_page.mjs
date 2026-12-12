// SPDX-License-Identifier: MPL-2.0
// The Reels page (web/reels/) driven as a person would (Playwright): a sound brought, sliced by silence, a cut dragged,
// its wear changed, the tape over its end, the preview against the host's render of the same bank, the library kept
// across a reload, sounds too long, too fine or not sound at all, the microphone (a fake one, only with REELS_MIC=1:
// the computer may ask for the microphone even so), and screenshots.
//   sh tests/reels_page.sh PLAYWRIGHT_DIR SHOTS_DIR   (serves web/reels/ and the fonts, and runs this), or by hand:
//   node reels_page.mjs http://127.0.0.1:PORT/reels/ SHOTS_DIR BANK F32 WORK
// BANK, F32: build/host/bank_f0.bank and build/host/tape_bank_render.f32 (tests/run_tests.sh makes them); WORK: a
// folder for the sound files it makes (one is 38 MB).
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const [URL, SHOTS, BANK, F32, WORK] = process.argv.slice(2);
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

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
async function open(width = 1280, height = 1000) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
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
  check((await page.locator("#load").isDisabled()) && !(await state(page)).over, "two reels that fit");

  // a second, 30 s file: over the end, and by how much
  await page.setInputFiles("#file", long30);
  await settle(page, 3);
  s = await state(page);
  const meter = await page.textContent("#meter-text"), why = await page.textContent("#load-why");
  check(s.over > 0 && meter.includes(`Over by ${fmt(s.over)} bytes`), "30 s more: the meter is over, and says by how much", meter);
  check((await page.locator("#load").isDisabled()) && why.includes(fmt(s.over)), "Load is disabled and says by how much", why);
  check(await page.evaluate(() => window.reelsPage.bank() === null), "no bank to load while over");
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
