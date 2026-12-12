// BLOOM in the web emulator, driven with a mouse as a player would (Playwright): every panel feature, checked by the
// screen's pixels, the lights, the screen reader's text and the sound that comes out.
//   npm install playwright && npx playwright install chromium-headless-shell
//   serve the built site (base/tools/make_site.py) on this computer, then: node emu_test.mjs http://127.0.0.1:PORT/emu/ SHOTS_DIR
// MIDI is not tested here (Web MIDI is taken away from every page: a real FM-1 may be on this computer): bend, pedal, the controllers and MIDI clock are tested in the host simulator (run_tests.sh).
import { chromium } from "playwright";
const URL = process.argv[2], SHOTS = process.argv[3];
const res = [];
const check = (ok, what, detail = "") => { res.push([!!ok, what]); console.log((ok ? "ok   " : "FAIL ") + what + (detail ? "  (" + detail + ")" : "")); };
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 1100, height: 1300 } });
// a real FM-1 may be connected to this computer, and the emulator has its MIDI part: no page here may reach Web MIDI
await ctx.addInitScript(() => { delete Navigator.prototype.requestMIDIAccess; });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
// (reader/words.js is the optional spoken voice, from a separate project: the page does without it; with it, the
// page asks for the app's words, which only the made site has, and writes what is said in small letters)
page.on("response", (r) => { if (r.status() >= 400 && !r.url().endsWith("reader/words.js") && !/\/words\/[0-9a-f]+\.json$/.test(r.url())) errors.push(r.status() + " " + r.url()); });
const saidText = () => page.evaluate(() => document.getElementById("said").textContent.toUpperCase());
const sleep = (ms) => page.waitForTimeout(ms);

async function switchOn() {
  await page.goto(URL);
  await page.click("#go");
  await page.waitForFunction(() => document.getElementById("status").textContent.startsWith("On"), null, { timeout: 20000 });
  await page.evaluate(() => {                      // a tap on the sound: its level every 10 ms
    const ac = gain.context, an = ac.createAnalyser();
    an.fftSize = 512; node.connect(an);
    const buf = new Float32Array(512); window.lv = [];
    setInterval(() => { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; window.lv.push(Math.sqrt(s / 512)); }, 10);
  });
  await sleep(3600);                               // the boot picture
}
const centre = (what, name) => page.evaluate(([what, name]) => {
  const c = what === "key" ? keys[name] : what === "btn" ? buttons[name] : knobs[name];
  const r = c.hit.getBoundingClientRect();
  c.hit.scrollIntoView({ block: "center" });
  const q = c.hit.getBoundingClientRect();
  return [q.x + q.width / 2, q.y + q.height / 2];
}, [what, name]);
async function down(what, name, shift) { const [x, y] = await centre(what, name); await page.mouse.move(x, y); if (shift) await page.keyboard.down("Shift"); await page.mouse.down(); if (shift) await page.keyboard.up("Shift"); }
async function tap(what, name, ms = 90) { await down(what, name); await sleep(ms); await page.mouse.up(); await sleep(70); }
const press = (name, ms) => tap("btn", name, ms);
async function latch(what, name) { await down(what, name, true); await page.mouse.up(); await sleep(70); }   // Shift-click: held until clicked again
const W = [0, 2, 4, 6, 7, 9, 11, 12, 14, 16, 18, 19, 21, 23, 24, 26], B = [1, 3, 5, 8, 10, 13, 15, 17, 20, 22, 25];
const white = (i, ms) => tap("key", W[i], ms), black = (i, ms) => tap("key", B[i], ms);
async function turn(name, n) {
  const [x, y] = await centre("knob", name);
  await page.mouse.move(x, y);
  for (let i = 0; i < Math.abs(n); i++) { await page.mouse.wheel(0, n > 0 ? -100 : 100); await sleep(25); }
  await sleep(120);
}
const px = (x, y) => page.evaluate(([x, y]) => Array.from(img.data.slice((y * 240 + x) * 4, (y * 240 + x) * 4 + 3)), [x, y]);
const hash = (x0, y0, x1, y1) => page.evaluate(([x0, y0, x1, y1]) => { let h = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * 240 + x) * 4; h = (h * 31 + img.data[o] * 3 + img.data[o + 1] * 5 + img.data[o + 2] * 7) >>> 0; } return h; }, [x0, y0, x1, y1]);
const lights = () => page.evaluate(() => ({ b: emuLast.buttons, k: emuLast.keys, dk: emuLast.dimKeys }));
const lit = async (bit) => ((await lights()).b >> bit & 1) === 1;
const BT = { FX: 0, SEL: 1, ENV: 2, LFO: 3, EDIT: 4, GLO: 5, HOME: 6, SAVE: 7, ARP: 8, SEQ: 9, PLAY: 10, REC: 11 };
const mark = () => page.evaluate(() => window.lv.length);
const level = (from) => page.evaluate((from) => { const a = window.lv.slice(from); return a.length ? Math.max(...a) : 0; }, from);
const tail = (n) => page.evaluate((n) => Math.max(...window.lv.slice(-n)), n);
const onsets = (from) => page.evaluate((from) => {   // times the level jumps up
  const a = window.lv.slice(from); let n = 0, last = -99;
  for (let i = 3; i < a.length; i++) if (a[i] > 0.01 && a[i] > 2.2 * Math.max(a[i - 3], 0.002) && i - last > 8) { n++; last = i; }
  return n;
}, from);
const shot = (name) => page.locator("#screen").screenshot({ path: `${SHOTS}/${name}.png` });
const cell = (t, i) => px(28 + 13 * i + 5, 34 + 23 * t + 8);          // the sequencer's step i of track t
const coloured = (c) => Math.max(...c) - Math.min(...c) > 40;
const drawn = (c) => Math.max(...c) > 12;
const row = async (t) => { let n = 0; for (let i = 0; i < 16; i++) n += coloured(await cell(t, i)); return n; };
async function quiet(ms = 6000) { const t0 = Date.now(); while (Date.now() - t0 < ms && (await tail(30)) > 0.003) await sleep(200); }

// ---------------------------------------------------------------- the instrument
await switchOn();
check(errors.length === 0, "the page starts with no errors", errors.join(" | "));
check(drawn(await px(12, 12)) || (await hash(0, 0, 240, 30)) !== 0, "the screen is drawn after the boot picture");
await shot("01-boot");
const knobNames = await page.evaluate(() => Object.keys(knobs));
const PRESET = knobNames.find((n) => n.startsWith("PRESET")), ALGO = knobNames.find((n) => n.startsWith("ALGO")), SELECT = "SELECT";
const K = [1, 2, 3, 4].map((i) => knobNames.find((n) => n.endsWith(String(i))));

// the first run (nothing saved yet): the demo with PRESS PLAY; it plays; HOME and REC held leave it for project 1
await sleep(600);
const first = await saidText();
await shot("00-first-run");
let m0 = await mark(); await press("PLAY"); await sleep(3500);
check((await onsets(m0)) >= 3, "the first run: PLAY plays the demo", (await onsets(m0)) + " onsets, said at the start " + JSON.stringify(first));
await shot("00b-first-run-plays");
await latch("btn", "HOME"); await latch("btn", "REC"); await sleep(2500); await latch("btn", "REC"); await latch("btn", "HOME"); await sleep(900);
check((await saidText()) === "PROJECT 1", "HOME and REC held: the demo is left for project 1", JSON.stringify(await saidText()));
await press("EDIT"); await sleep(400); await quiet();
let m = await mark();
await down("key", W[7]); await sleep(150);
check(((await lights()).k >> W[7] & 1) === 1, "a held key lights");
await sleep(250); await page.mouse.up(); await sleep(400);
check((await level(m)) > 0.01, "sound 1 (BOWED GONG) sounds from a key", "level " + (await level(m)).toFixed(3));
await quiet();

let at = 1;
for (const [n, name] of [[25, "HARP (string)"], [4, "SING BOWL (bowl)"], [55, "KICK (drum)"], [54, "KIT"], [64, "VOICES (tape)"], [49, "SUB BASS (a long drum)"]]) {
  await turn(PRESET, n - at); at = n; await sleep(200);
  m = await mark(); await white(7, n === 4 ? 1500 : 250); await sleep(500);   // (a bowl is bowed: held a while)
  const lv = await level(m);
  check(lv > 0.01, `sound ${n} ${name} sounds`, "level " + lv.toFixed(3));
  if (n === 64) await shot("02-tape");
  await quiet(3000);
}
// a long drum stops with its key
m = await mark(); await white(7, 200); await sleep(900);
check((await tail(20)) < 0.02, "SUB BASS stops when its key is let go", "level after " + (await tail(20)).toFixed(4));

await turn(PRESET, 25 - at); at = 25;               // HARP for the editing
const top0 = await hash(120, 0, 240, 30), bot0 = await hash(0, 178, 240, 222), pg0 = await hash(0, 224, 126, 238);
await press("EDIT"); const pg1 = await hash(0, 224, 126, 238);
check(pg1 !== pg0, "EDIT turns the page");
for (let i = 0; i < 4; i++) await press("EDIT");
check((await hash(0, 224, 126, 238)) === pg0, "five presses of EDIT come back to the first page");
await turn(SELECT, 1); check((await hash(0, 224, 126, 238)) === pg1, "SELECT turns the page too"); await turn(SELECT, -1);
await turn(K[0], 5);
check((await hash(0, 178, 240, 222)) !== bot0, "knob 1 changes the first value");
check(await lit(BT.SAVE), "SAVE lights when a sound is edited");
await shot("03-edited");
const botEdited = await hash(0, 178, 240, 222);
await turn(ALGO, 1); await sleep(200);
check((await hash(120, 0, 240, 30)) !== top0, "ALGORITHM changes the model");
m = await mark(); await white(7, 200); await sleep(400);
check((await level(m)) > 0.01, "the sound with its new model still sounds");
await turn(ALGO, -1); await sleep(200);
check((await hash(120, 0, 240, 30)) === top0, "and back");
// the tape's REEL past the films: the first of the player's eight places, which is empty until reels are loaded
await turn(ALGO, 5); await sleep(200);
await turn(K[0], 6); await sleep(300);
check((await saidText()).includes("EMPTY"), "REEL 6 says EMPTY", JSON.stringify(await saidText()));
await turn(K[0], -6); await turn(ALGO, -5); await sleep(200);
check((await hash(120, 0, 240, 30)) === top0, "and the model is back");
await quiet(4000);
await press("OCT+"); await sleep(150);
check((await hash(0, 0, 240, 30)) !== (await (async () => { await sleep(1500); return hash(0, 0, 240, 30); })()), "OCT+ shows its message, and it goes away");
await press("OCT-"); await sleep(1500);

// the arpeggiator
m = await mark(); await down("key", W[7]); await sleep(1500); await page.mouse.up(); await sleep(300);
const plain = await onsets(m);
await quiet(4000);
await press("ARP"); check(await lit(BT.ARP), "ARP lights");
m = await mark(); await down("key", W[7]); await sleep(1500); await page.mouse.up(); await sleep(300);
const arp = await onsets(m);
check(plain <= 2 && arp >= 6, "the arpeggiator repeats a held key", `${plain} onset held plainly, ${arp} with ARP in 1.5 s`);
await press("ARP"); check(!(await lit(BT.ARP)), "ARP off again");
await quiet(4000);

// the room's freeze, on FX
await turn(PRESET, 45 - at); at = 45;               // CATHEDRAL
await white(7, 300); await sleep(200);
await press("FX"); check(await lit(BT.FX), "FX lights: the room is frozen");
await sleep(300); check((await saidText()) === "ROOM FROZEN", "the screen reader says so", JSON.stringify(await saidText()));
await sleep(3500); const frozen = await tail(40);
await press("FX"); check(!(await lit(BT.FX)), "FX again lets it go");
await sleep(5000); const freed = await tail(40);
check(frozen > 0.004 && freed < frozen * 0.5, "a frozen room rings on, a freed one dies away", `frozen ${frozen.toFixed(4)} after 3.5 s, freed ${freed.toFixed(4)} 5 s later`);

// ---------------------------------------------------------------- the sequencer
await press("SEQ"); await sleep(300);
check(await lit(BT.SEQ), "SEQ lights");
await sleep(500); check((await saidText()).startsWith("SEQUENCER. TRACK 1."), "the screen reader reads the sequencer's view", JSON.stringify(await saidText()));
check(drawn(await cell(0, 0)) && !coloured(await cell(0, 0)) && (await row(4)) === 0, "its view: five rows of empty steps");
await turn(ALGO, 4); await sleep(200);
for (const i of [0, 4, 8, 12]) await white(i);
await sleep(250);
check((await row(4)) === 4, "four taps on the white keys: four steps on the kit's row", (await row(4)) + " set");
const l0 = await lights();
check([0, 4, 8, 12].every((i) => (l0.dk >> W[i] & 1) || (l0.k >> W[i] & 1)), "the keys of the set steps are lit");
await shot("04-seq-kit");
m = await mark(); await press("PLAY");
check((await saidText()) === "SEQUENCER PLAYING", "the screen reader says it plays");
let seen = new Set(), heads = new Set();
for (let i = 0; i < 45; i++) { const l = await lights(); seen.add(l.b >> BT.PLAY & 1); heads.add(l.k); await sleep(50); }
const kicks = await onsets(m);
check(seen.size === 2, "PLAY blinks with the beat");
check(heads.size >= 6, "a lit key moves along the steps", heads.size + " places seen");
check(kicks >= 3 && kicks <= 6, "the kicks are heard, two a second at 120", kicks + " onsets in about 2.4 s");
await white(4); await sleep(200); check((await row(4)) === 3, "a tap on a set step clears it");
await white(4); await sleep(200); check((await row(4)) === 4, "and a tap sets it again");
const kn0 = await hash(0, 178, 240, 222);
await latch("key", W[8]); await sleep(150);
const knHeld = await hash(0, 178, 240, 222);
await turn(K[3], -4); await shot("05-seq-step");
const knTurned = await hash(0, 178, 240, 222);
await latch("key", W[8]); await sleep(300);
check(knHeld !== kn0 && knTurned !== knHeld && (await row(4)) === 4, "a held step shows its own four values, a knob changes one, and the step stays");
// a lock: EDIT with the step held is its lock page; a knob there locks a value to the step; OCT- takes its locks off
await latch("key", W[8]); await sleep(150);
await press("EDIT"); await sleep(700);
check((await saidText()).startsWith("LOCK STEP 9."), "EDIT with a step held is its lock page", JSON.stringify(await saidText()));
await turn(K[0], 3); await sleep(700);
check((await saidText()).endsWith(" LOCKED"), "a knob there locks that value to the step", JSON.stringify(await saidText()));
await shot("05b-seq-lock");
await press("OCT-"); await sleep(400);
check((await saidText()) === "STEP LOCKS CLEARED", "OCT- on the lock page takes the step's locks off", JSON.stringify(await saidText()));
await latch("key", W[8]); await sleep(300);
check((await row(4)) === 4 && (await lit(BT.SEQ)), "and the step and the sequencer's view stay");
await black(2);                                     // the hat
for (const i of [2, 6, 10, 14]) await white(i);
await sleep(250);
check((await row(4)) === 4, "a black key chooses another drum: its steps are shown, the kick's set aside", (await row(4)) + " bright");
await turn(K[2], -8); await sleep(250);
{ const first = await cell(4, 2), again = await cell(4, 10);   // (one timeline: a shorter track comes round again, fainter)
  check(coloured(first) && drawn(again) && Math.max(...again) < Math.max(...first) - 30, "LENGTH 8: the kit's eight steps come round again in the sixteen, fainter", `${first} / ${again}`); }
await turn(K[2], 8); await sleep(200);
await turn(K[0], -6); await turn(K[0], 6);          // TEMPO there and back
await turn(K[1], 6); await turn(K[1], -6);          // SWING there and back
await turn(ALGO, -3); await sleep(200);             // track 2
await press("REC"); await sleep(100);
check(await lit(BT.REC), "REC lights");
await white(3, 200); await sleep(300); await white(5, 120); await sleep(600);
const rec = await row(1);
check(rec >= 1 && rec <= 3, "keys played while recording are written on track 2", rec + " steps");
await press("REC"); await sleep(1600);
check(!(await lit(BT.REC)) && (await row(1)) === rec, "REC again: recording off, the steps stay");
await shot("06-seq-recorded");
await turn(K[3], -10); await turn(K[3], 10);        // LEVEL there and back
await latch("btn", "GLO"); await white(4); await latch("btn", "GLO"); await sleep(1500);
m = await mark(); await sleep(2000); const mutedKicks = await onsets(m);
check((await row(4)) === 0, "GLO and the fifth white key: the kit's row goes dark");
await latch("btn", "GLO"); await white(4); await latch("btn", "GLO"); await sleep(1500);
check((await row(4)) > 0, "and plays again");
await turn(ALGO, 3); await sleep(200);              // the kit: its pattern B is empty, then a copy
await turn(SELECT, 1); await sleep(2300);
check((await row(4)) === 0 && (await row(1)) === 0, "SELECT: pattern B, empty, from the next bar");
await shot("07-seq-b");
await turn(SELECT, -1); await sleep(2300);
check((await row(4)) > 0, "back to A");
await latch("btn", "GLO"); await turn(SELECT, 2); await latch("btn", "GLO"); await sleep(2300);
check((await row(4)) > 0 && (await row(1)) === rec, "GLO held: SELECT takes the pattern along to C");
await turn(ALGO, -3); await sleep(200);
await press("REC", 1300); await sleep(400);
check((await row(1)) === 0 && !(await lit(BT.REC)), "REC held: track 2 cleared (in C)");
await turn(SELECT, -2); await sleep(2300);
check((await row(1)) === rec, "pattern A still has it");
await press("SAVE"); await sleep(300);
check(await lit(BT.SAVE), "SAVE while it plays is refused (still lit)");
await press("PLAY"); await sleep(400);
seen = new Set(); for (let i = 0; i < 12; i++) { seen.add((await lights()).b >> BT.PLAY & 1); await sleep(50); }
check(seen.size === 1, "PLAY again stops it");
await press("SAVE"); await sleep(1800);
check(!(await lit(BT.SAVE)), "stopped: SAVE saves, and its light goes out");
// projects: HOME and a white key; a project saves itself three seconds after it was last changed
await latch("btn", "HOME"); await white(1); await latch("btn", "HOME"); await sleep(400);
check((await saidText()) === "PROJECT 2" && (await row(1)) === 0 && (await row(4)) === 0, "HOME and the second white key: project 2, empty", JSON.stringify(await saidText()));
await sleep(1400);
for (const i of [1, 5, 9]) await white(i);
await sleep(300);
check((await row(1)) === 3 && (await lit(BT.SAVE)), "three steps in project 2: SAVE lights (not saved yet)");
await shot("08-project-2");
await sleep(3800);
check(!(await lit(BT.SAVE)), "three seconds later it has saved itself: the light goes out");
// HOME and REC held for two seconds, and again when it asks: the open project is cleared (and only it)
await latch("btn", "HOME"); await latch("btn", "REC"); await sleep(2500); await latch("btn", "REC"); await latch("btn", "HOME"); await sleep(500);
check((await saidText()) === "CLEAR PROJECT 2? HOLD AGAIN" && (await row(1)) > 0, "HOME and REC held: it asks, and project 2 is as it was", JSON.stringify(await saidText()) + " " + (await row(1)));
await latch("btn", "HOME"); await latch("btn", "REC"); await sleep(2500); await latch("btn", "REC"); await latch("btn", "HOME"); await sleep(500);
check((await saidText()) === "PROJECT 2 CLEARED" && (await row(1)) === 0, "HOME and REC held again: project 2 is cleared", JSON.stringify(await saidText()) + " " + (await row(1)));
for (const i of [1, 5, 9]) await white(i);          // (its three steps again, for the reload check below)
await sleep(3800);
// the demo: HOME and the fifth white key; its steps carry locks (a held locked step's lock page says so), and it plays
await latch("btn", "HOME"); await white(4); await latch("btn", "HOME"); await sleep(600);
check((await saidText()) === "PROJECT DEMO" || (await saidText()).includes("DEMO"), "HOME and the fifth white key: the demo", JSON.stringify(await saidText()));
await turn("SELECT", 1); await sleep(300);
await latch("key", W[0]); await sleep(200); await press("EDIT"); await sleep(700);
check(/ 9 OF 128 LOCKS\.$/.test(await saidText()), "the demo's pattern B has its nine locks", JSON.stringify(await saidText()));
await press("EDIT"); await press("EDIT"); await sleep(200); await latch("key", W[0]); await sleep(300);
await turn("SELECT", -1); await sleep(300);
m = await mark(); await press("PLAY"); await sleep(4000);
check((await onsets(m)) >= 4, "the demo plays", (await onsets(m)) + " onsets");
await press("PLAY"); await sleep(400);
await latch("btn", "HOME"); await white(0); await latch("btn", "HOME"); await sleep(400);
check((await row(1)) === rec && (await row(4)) > 0, "project 1 again: its own patterns");
// the song: SEQ again shows its slots; slot 1 pattern A, slot 2 pattern C twice, played round
await press("SEQ"); await sleep(600);
check((await saidText()).startsWith("SONG. SLOT 1."), "SEQ again: the song's view", JSON.stringify(await saidText()));
const slot = (i) => px(9 + 28 * (i % 8) + 18, 36 + 66 * Math.floor(i / 8) + 40);
await turn(K[0], 1); await white(1); await turn(K[0], 3); await turn(K[1], 1); await turn(K[2], 1); await white(0); await sleep(400);
check(coloured(await slot(0)) && coloured(await slot(1)) && !coloured(await slot(2)), "two slots set with the knobs");
await shot("08b-song");
m = await mark(); await press("PLAY"); await sleep(2600);
const s1 = await saidText(); await sleep(1700);
check((await onsets(m)) >= 4, "the song plays", (await onsets(m)) + " onsets");
await press("SEQ"); await sleep(300);
check((await row(1)) === 0 && (await row(4)) > 0, "after pattern A's bar it has moved on to pattern C (track 2 cleared there)");
await press("PLAY"); await sleep(300);
// from slot 2, with slot 3 empty and slot 4 pattern A; and a key recorded while the song plays
await press("SEQ"); await sleep(300); await white(3); await turn(K[0], 1); await white(1); await press("SEQ"); await sleep(300);
await press("REC"); await press("PLAY"); await sleep(700);
check((await row(1)) === 0 && (await lit(BT.REC)), "PLAY starts at the slot chosen: slot 2, pattern C");
await white(7, 150); await sleep(500);
check((await row(1)) >= 1, "a key played while the song runs is recorded into the pattern that plays", (await row(1)) + " steps in C");
await sleep(3300);
check((await row(1)) === rec, "after C's two rounds the empty slot 3 is skipped: slot 4, pattern A");
await press("PLAY"); await sleep(300);
await press("SEQ"); await sleep(300); await turn(K[2], -1); await press("SEQ"); await sleep(300);   // the song off again
await turn(SELECT, -2); await sleep(400);
check((await row(1)) === rec, "song off, pattern A chosen by hand again");
await press("EDIT"); await sleep(400);
check(!(await lit(BT.SEQ)), "EDIT leaves the sequencer's view");
// ---------------------------------------------------------------- the plate: one sound, or a strip of sand a part
// (every part's view: six strips of 21 lines with two black lines between, each with its track's mark at the left)
const strips = () => page.evaluate(() => {
  const at = (x, y) => { const o = (y * 240 + x) * 4; return Math.max(img.data[o], img.data[o + 1], img.data[o + 2]); };
  let gaps = 0, tags = 0, lanes = 0;
  for (let l = 0; l < 6; l++) {
    let g = 0, t = 0, n = 0;
    for (let x = 0; x < 240; x++) g = Math.max(g, at(x, 32 + 23 * l + 21), at(x, 32 + 23 * l + 22));
    for (let y = 1; y < 11; y++) for (let x = 2; x < 10; x++) t = Math.max(t, at(x, 32 + 23 * l + y));
    for (let y = 0; y < 21; y++) for (let x = 12; x < 240; x++) n += at(x, 32 + 23 * l + y) > 60;
    gaps += g < 8; tags += t > 60; lanes += n > 40;
  }
  return { gaps, tags, lanes };
});
await quiet(); await sleep(4500);
let st = await strips();
check(st.gaps < 6, "stopped and quiet: the one sound's plate", JSON.stringify(st));
await press("HOME"); await sleep(500);
st = await strips();
check((await saidText()).includes("VIEW ALL PARTS") && st.gaps === 6 && st.tags === 6, "HOME: a strip of sand for every part", JSON.stringify(st));
await press("PLAY"); await sleep(2500);
st = await strips();
check(st.lanes >= 2, "playing: the strips of the parts that sound light up", JSON.stringify(st));
await shot("08c-all-parts");
await press("HOME"); await sleep(500);
st = await strips();
check((await saidText()).includes("VIEW ONE SOUND") && st.gaps < 6, "HOME again: the one sound, though the sequencer plays", JSON.stringify(st));
await press("HOME"); await sleep(500);
st = await strips();
check((await saidText()).includes("VIEW AUTO") && st.gaps === 6 && st.tags === 6, "HOME again: as it suits, and with the sequencer playing that is every part", JSON.stringify(st));
await press("PLAY"); await sleep(300);
await turn(ALGO, 0);
await sleep(1500);                                  // (the store on its way to the page)

// ---------------------------------------------------------------- switched off and on: what was saved
await switchOn();
await press("SEQ"); await sleep(400);
check((await row(4)) > 0 && (await row(1)) === rec, "after a restart the patterns are there", `kit ${await row(4)}, track 2 ${await row(1)}`);
await shot("09-seq-reloaded");
await press("EDIT"); await sleep(300);
await shot("10-reloaded-sound");
await turn(PRESET, 25 - 45); await sleep(300);      // it comes back on track 1's sound as saved (45), not on sound 1
check((await hash(0, 178, 240, 222)) === botEdited, "it starts on the sound it was saved on, and the edited sound kept its value");
m = await mark(); await press("PLAY"); await sleep(1500); const again = await onsets(m); await press("PLAY");
check(again >= 2, "the saved pattern plays", again + " onsets");
await sleep(400); await press("SEQ"); await sleep(300); await turn(ALGO, 1);
await latch("btn", "HOME"); await white(1); await latch("btn", "HOME"); await sleep(500);
check((await row(1)) === 3, "project 2 kept what was never saved by hand", (await row(1)) + " steps");
check(errors.length === 0, "no errors on the page throughout", errors.join(" | "));
const bad = res.filter((r) => !r[0]).length;
console.log(`\n${res.length - bad} of ${res.length} checks passed`);
await browser.close();
process.exit(bad ? 1 : 0);
