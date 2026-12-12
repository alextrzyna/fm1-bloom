// SPDX-License-Identifier: MPL-2.0
// web/reels/bank.js against tools/reelbank.py: node tests/bank_js_test.mjs FIXTURES BANKS
//   FIXTURES  the folder `reelbank.py fixtures` wrote: the JavaScript must make the Python's bytes
//   BANKS     the folder run_tests.sh made film 0's bank and the broken banks in (bank_f0.bank, bank_break_RULE.bank)
import { readFileSync } from "node:fs";
import { packBlock, unpackBlock, mulaw, autoSlices, pauseSlices, buildBank, checkBank, reelSize, runs, bankRoom } from "../web/reels/bank.js";

const [fx, banks] = process.argv.slice(2);
let fails = 0;
const ok = (good, what) => { console.log((good ? "ok   " : "FAIL ") + what); if (!good) fails++; };
const bytes = (path) => new Uint8Array(readFileSync(path));
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const f32 = (path) => { const b = bytes(path); return new Float32Array(b.buffer, 0, b.length / 4); };
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const hex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const reelOf = (r) => r && { name: r.name, mulaw: hex(r.mulaw), rate: r.rate, shift: r.shift, slices: r.slices };

// the windows
ok(bankRoom() === 155432 && bankRoom(true) === 163624 && runs().length === 30 && runs(true).length === 31, "30 runs, room 155,432 (31, 163,624 with W3)");

// the banks: the same bytes as Python's, and a bank the checker takes whole
const t0 = performance.now();
for (const b of json(`${fx}/banks.json`).banks) {
  const reels = b.reels.map(reelOf), want = bytes(`${fx}/${b.file}`);
  const got = buildBank(reels, b.w3);
  ok(same(got, want), `${b.file}: buildBank equals the reference (${got.length} B)`);
  const back = checkBank(got, b.w3), slots = Array.from({ length: 8 }, (_, i) => reels[i] || null);
  ok(back.every((g, i) => (g === null) === (slots[i] === null) && (!g || (g.name === slots[i].name && g.rate === slots[i].rate &&
      g.shift === slots[i].shift && same(g.slices, slots[i].slices) && g.mulaw.length === slots[i].mulaw.length))), `${b.file}: checkBank reads the slots back`);
  ok(back.every((g, i) => !g || slots[i].shift !== 0 || same(g.mulaw, slots[i].mulaw)), `${b.file}: a reel at shift 0 decodes to its own samples`);
}
console.log("(the four banks took %d ms)", Math.round(performance.now() - t0));

// too big
{
  const tb = json(`${fx}/banks.json`).toobig;
  let got = null;
  try { buildBank(tb.reels.map(reelOf)); } catch (e) { got = e.tooBigBy; }
  ok(got === tb.by, `too big by ${tb.by} bytes, as the reference says (${got})`);
}
{
  let msg = null;
  try { buildBank(Array(9).fill(null)); } catch (e) { msg = e.message; }
  ok(msg && msg.includes("more than"), "nine reels: refused");
  try { buildBank([{ name: "a", mulaw: new Uint8Array(3), rate: 1, shift: 0, slices: [0] }]); msg = null; } catch (e) { msg = e.message; }
  ok(msg && msg.includes("name"), "a name with a small letter: refused");
}

// the meter's size: the tables and the blocks of a reel, as the bank spends them
{
  const b = json(`${fx}/banks.json`).banks[3], r = reelOf(b.reels[0]);
  const bank = buildBank([r]);
  const at = 16 + 16, table = new DataView(bank.buffer).getUint32(at, true);
  const nb = Math.ceil(r.mulaw.length / 256), end = new DataView(bank.buffer).getUint32(table + 4 * (nb - 1), true);
  ok(reelSize(r) <= bank.length - 720 && reelSize(r) > bank.length - 720 - 4096 && unpackBlock(bank, end).end + 4 === bank.length,
     `reelSize ${reelSize(r)} B against a bank of ${bank.length - 720} B after its header`);
}

// the checker takes film 0's bank and refuses every broken one, for the rule the reference names
const WORD = { magic: "magic", version: "version", crc: "crc", length: "length", rate: "rate", slices0: "slices", slices17: "slices",
  starts: "starts", table: "table outside", block: "outside [", straddle: "straddle", shift: "shift", slots: "slots", name: "name",
  start0: "starts", tablerun: "table across", low: "outside [", step: "step", alias: "overlap" };
ok(checkBank(bytes(`${banks}/bank_f0.bank`))[0].name.length > 0, "bank_f0.bank is a bank");
for (const [rule, word] of Object.entries(WORD)) {
  let msg = null;
  try { checkBank(bytes(`${banks}/bank_break_${rule}.bank`)); } catch (e) { msg = e.message; }
  ok(msg !== null && msg.includes(word), `break ${rule}: refused (${msg})`);
}

// the check's work is bounded by the bank's size (reelbank.py crafted): counted in blocks decoded, not in time
{
  const work = (file) => { const seen = { blocks: 0 }; let slots = null, msg = null;
    try { slots = checkBank(bytes(`${banks}/${file}`), false, seen); } catch (e) { msg = e.message; }
    return { slots, msg, blocks: seen.blocks }; };
  const h = work("bank_hostile.bank"), c = work("bank_crowded.bank"), a = work("bank_alike.bank");
  ok(h.msg !== null && h.msg.includes("overlap") && h.blocks === 0, `the hostile bank: refused before a block is decoded (${h.msg}; ${h.blocks} blocks)`);
  ok(c.slots && c.slots.every((r) => r && r.rate === 3 && r.shift === 4) && c.blocks > 1200, `the crowded bank (a third rate, 4 bits, full): taken, ${c.blocks} blocks`);
  ok(a.slots && a.slots[0].name === "ALIKE" && a.blocks === Math.floor((bankRoom() - 720) / 41) && a.blocks <= 4 * c.blocks,
     `the most work a bank the rules take can ask: ${a.blocks} blocks, against the crowded bank's ${c.blocks}`);
}

// the silence rule on two films, a burst of speech, and the closest cuts joined
for (const c of json(`${fx}/slices.json`)) {
  const got = autoSlices(f32(`${fx}/${c.file}`), c.rate, c.most);
  ok(same(got, c.cuts), `autoSlices ${c.file} rate ${c.rate.toFixed(0)} most ${c.most}: ${got.length} cuts`);
}

// the rule that hears the noise floor (pauseSlices): four bursts of "speech" with pauses, clean and then under hiss
// and crackle as loud as an old film's (the plain rule finds no pause there)
{
  const rate = 14705.88, n = Math.round(rate * 4), starts = [0.2, 1.2, 2.1, 3.1].map((t) => Math.round(t * rate));
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296 - 0.5;
  const speech = new Float32Array(n);
  for (const s of starts)
    for (let i = 0; i < Math.round(0.55 * rate); i++)
      speech[s + i] = 0.6 * Math.sin(2 * Math.PI * 180 * i / rate) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 6 * i / rate)) * Math.min(1, i / 60);
  const near = (cuts) => cuts.length === 4 && cuts[0] === 0 && [1, 2, 3].every((k) => cuts[k] <= starts[k] && starts[k] - cuts[k] < 0.04 * rate);
  const clean = pauseSlices(speech, rate, 16);
  ok(same(clean.cuts, autoSlices(speech, rate, 16)) && near(clean.cuts), `pauseSlices on a clean sound: the plain rule's cuts (${clean.cuts.join(" ")})`);
  const noisy = Float32Array.from(speech, (v) => v + 0.2 * rnd());           // hiss about 17 dB under the speech
  for (let t = 0.05; t < 4; t += 0.37) noisy[Math.round(t * rate)] += 0.9;    // crackle: single-sample clicks, some in the pauses
  const plain = autoSlices(noisy, rate, 16), got = pauseSlices(noisy, rate, 16);
  ok(plain.length === 1, `the plain rule finds no pause under the hiss (${plain.length} slice)`);
  ok(near(got.cuts), `pauseSlices under hiss and crackle: a cut before each burst (${got.cuts.join(" ")}; want just before ${starts.join(" ")})`);
  ok(got.floor > 0.04 && got.floor < 0.08 && got.limit > got.floor * 1.5 && got.limit < 0.3, `it says the floor and the level it cut under (${got.floor.toFixed(3)}, ${got.limit.toFixed(3)})`);
  const hiss = Float32Array.from({ length: n }, () => 0.2 * rnd());
  ok(pauseSlices(hiss, rate, 16).cuts.length === 1, "noise alone: one slice");
  const tone = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 220 * i / rate));
  ok(pauseSlices(tone, rate, 16).cuts.length === 1, "a sound with no pause: one slice");
  ok(pauseSlices(new Float32Array(0), rate, 16).cuts.length === 1 && pauseSlices(new Float32Array(n), rate, 16).cuts.length === 1, "nothing, and silence: one slice");
  const many = pauseSlices(noisy, rate, 3).cuts;
  ok(many.length === 3 && many[0] === 0, `no more than the most asked for (${many.join(" ")})`);
}

// mu-law on 10,000 random samples
{
  const got = mulaw(f32(`${fx}/ulaw_in.f32`)), want = bytes(`${fx}/ulaw_out.bin`);
  ok(got.length === 10000 && same(got, want), "mulaw equals the reference on 10,000 samples");
}

// blocks: a block of noise at every shift, packed and unpacked
{
  const steps = Array.from({ length: 256 }, (_, i) => (i * 37) % 256);
  let good = true;
  for (let s = 0; s <= 4; s++) {
    const blk = packBlock(steps, s), back = unpackBlock(Uint8Array.from([...blk, 0, 0, 0, 0]), 0);
    good &&= blk[0] >> 5 === s && back.end === blk.length && back.mulaw.length === 256;
  }
  ok(good, "packBlock and unpackBlock agree on noise at every shift");
}

console.log(fails ? `bank_js_test: ${fails} FAILED` : "bank_js_test: ok");
process.exit(fails ? 1 : 0);
