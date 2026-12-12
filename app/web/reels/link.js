// SPDX-License-Identifier: MPL-2.0
// The Reels page's link to BLOOM: the bank sent, read back or cleared through the platform's companion files
// (base/docs/COMPANION.md, "0x61 files"; app.c's file 0, "reels"), over Web MIDI to an FM-1 on USB, or to the
// firmware's emulator in another tab of this site (its port part, ../emu/parts/port_client.js). The framing, the
// requests and finding FM-1s are the platform's own client, ../companion/companion.js, which the site carries with
// companion = true (tools/make_site.py; it imports ../fm1ports.js from the site's top).
//   const l = link("fm1")  or  link("emu");
//   await l.find() -> {name, room, size} | null;  await l.load(bytes, onProgress);  await l.read(onProgress) -> bytes;
//   await l.clear();  l.missing() -> the LinkError that says nothing answered (when find gave null)
// Every failure is a LinkError: its message is for the person, in words; `why` names the case for the page (busy,
// none, nomidi, denied, other, old, big, refused, dropped, flash, odd).
//
// The waits: the FM-1 answers a begin only once it has erased the sectors the bank will cover (up to 38: about a
// second) and a commit once TAPE has checked the whole bank (a few hundred milliseconds), so a request is given 3 s
// before it is sent again, three times in all (the companion page gives 1 s). A data frame lost is sent again within
// the FM-1's five seconds. window.reelsLinkMs, if set, is a test's shorter wait.
import { Companion, CompanionError, findCompanions, crc32 } from "../companion/companion.js";

const BEGIN = 3, DATA = 4, COMMIT = 5, DELETE = 6, CHUNK = 512;
const WAIT = () => globalThis.reelsLinkMs || 3000;
const p32 = (v) => [v & 0xff, v >> 8 & 0xff, v >> 16 & 0xff, v >>> 24 & 0xff];
const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
const fmt = (n) => Math.round(n).toLocaleString("en-US");

export class LinkError extends Error {
  constructor(why, message) { super(message); this.why = why; }
}

// the emulators running in this browser, known from the start (they answer "who" within a moment): none if this
// copy of the page has no emulator beside it
let emus = null;
const emuReady = import("../emu/parts/port_client.js").then((m) => (emus = m.emuAccess())).catch(() => null);
const isEmu = (p) => String(p.input.id || "").startsWith("fm1-emu-");
/** an emulator is running in this browser now (for opening one only when there is none) */
export const emuHere = () => !!emus && [...emus.inputs.values()].some((p) => p.state === "connected");
/** this browser has Web MIDI (Chrome and Edge do; Firefox and Safari may not) */
export const hasMidi = () => typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";

const THE = { fm1: "the FM-1", emu: "the emulator" };
const cap = (s) => s[0].toUpperCase() + s.slice(1);

export function link(where) {
  const the = THE[where], The = cap(the);
  let midi = null, dev = null;                   // the Web MIDI access, once allowed; the BLOOM found last

  async function access() {
    if (where === "emu") {
      const a = await emuReady;
      if (!a) throw new LinkError("none", "This copy of the page has no emulator beside it.");
      return a;
    }
    if (!hasMidi()) throw new LinkError("nomidi", "This browser cannot reach an FM-1 over USB: Chrome and Edge can. The emulator and Save to a file work here.");
    if (!midi) {
      try { midi = await navigator.requestMIDIAccess({ sysex: true }); }
      catch (e) { throw new LinkError("denied", "The browser did not allow MIDI here. Allow MIDI (with SysEx) for this page in the browser's site settings, then try again."); }
    }
    return midi;
  }

  // a request's answer, or the link dropped in words
  async function ask(f) {
    try { return await f(); }
    catch (e) {
      if (e instanceof LinkError) throw e;
      if (e instanceof CompanionError && e.code === "busy") throw words(1);
      if (e instanceof CompanionError && e.code !== "silent")   // (a read that came in wrong: its CRC-32, a short chunk)
        throw new LinkError("dropped", `Some bytes were damaged on the way from ${the}. Try again.`);
      throw dropped();
    }
  }
  const dropped = () => new LinkError("dropped", where === "emu" ?
    "The emulator stopped answering. Keep its tab open and switched on, and try again." :
    "The FM-1 stopped answering. Check its USB cable and try again: a load goes on from where it stopped.");

  // a status (docs/COMPANION.md) at a step of a request, in words
  function words(st, step = "", n = 0) {
    switch (st) {
      case 1: return new LinkError("busy", `${The} is playing its sequencer: stop the FM-1 first (PLAY), then try again.`);
      case 2: return new LinkError("old", `This BLOOM on ${the} has no reels to load. Update it from the Install page first.`);
      case 3: return new LinkError("old", `This BLOOM on ${the} does not take reels. Update it from the Install page first.`);
      case 4: return new LinkError("big", `These reels take ${fmt(n)} bytes and ${the} holds ${fmt(dev ? dev.room : 0)}. Wear them more, trim them, or take one off.`);
      case 5: return new LinkError("dropped", `Some bytes were damaged on the way, so ${the} kept none of them. Try again.`);
      case 6: return step === "commit" ?
        new LinkError("refused", `${The} checked the bank and refused it: it is not one it can play, so ${the} has no reels of yours now. Try loading again; if it is refused again, this page has a fault.`) :
        new LinkError("flash", step === "begin" ? `${The} could not make room for the reels in its memory. Try again; if it happens again, switch it off and on.` :
          `${The} could not keep the reels in its memory. Try again; if it happens again, switch it off and on.`);
      case 7: return new LinkError("dropped", `The link to ${the} dropped partway. Try again: it goes on from where it stopped.`);
      default: return new LinkError("odd", `${The} did not understand this page (its answer was ${st}). Update BLOOM, and this page (reload it).`);
    }
  }

  // BLOOM on the other end, its file of reels: {name, room, size}, or null when nothing answers
  async function find() {
    const a = await access();
    const found = (await findCompanions(a)).filter((f) => (where === "emu") === isEmu(f));
    if (!found.length) return null;
    const f = found.find((x) => x.hello.name === "BLOOM");
    if (!f) throw new LinkError("other", `${The} runs ${found[0].hello.name}, not BLOOM. Install BLOOM on it to load reels.`);
    if (dev) dev.c.close();
    const c = new Companion(f.input, f.output, { timeout: WAIT(), tries: 3 });
    const file = (await ask(() => c.files())).find((x) => x.name === "reels");
    if (!file) { c.close(); throw words(2); }
    dev = { c, i: file.index, name: f.name, room: file.room, size: file.size };
    return { name: f.name, room: file.room, size: file.size };
  }
  const missing = () => new LinkError("none", where === "emu" ?
    "No emulator answered. Open it in another tab of this site, switch it on, and try again." :
    "No FM-1 answered. Plug it in with a USB data cable, switch it on with BLOOM, close other apps that use its MIDI, and try again.");
  async function found() {
    if (!(await find())) throw missing();
    return dev;
  }
  const op = (d, o, body = []) => ask(() => d.c.fileOp(o, d.i, body));

  // the bank, whole: begin (it resumes a write cut short), the data in order, commit. The FM-1 ends a load five
  // seconds after its last frame and erases what came, but the platform still offers to resume it: the first data
  // frame is then refused (6) and the write dropped, so on a 6 in the data it begins once more from the start
  async function load(bytes, onProgress) {
    const d = await found();
    if (bytes.length > d.room) throw words(4, "", bytes.length);
    const crc = crc32(bytes);
    for (let again = 0; ; again++) {
      let [st, b] = await op(d, BEGIN, [...p32(bytes.length), ...p32(crc)]);
      if (st) throw words(st, "begin", bytes.length);
      let next = u32(b, 0), lapsed = false;
      if (onProgress) onProgress(next, bytes.length);
      while (next < bytes.length) {
        [st, b] = await op(d, DATA, [...p32(next), ...bytes.subarray(next, next + CHUNK)]);
        if (st === 6 && !again) { lapsed = true; break; }
        if ((st && st !== 7) || b.length < 4) throw words(st, "data");
        next = u32(b, 0);                        // (7: one past where it stands; it says where, and it goes on from there)
        if (onProgress) onProgress(next, bytes.length);
      }
      if (lapsed) continue;
      [st] = await op(d, COMMIT);
      if (st) throw words(st, "commit");
      return;
    }
  }

  // the bank as it is on the other end (checked against its CRC-32 there); empty when it has none
  async function read(onProgress) {
    const d = await found();
    if (!d.size) return new Uint8Array(0);
    return ask(() => d.c.read(d.i, onProgress));
  }

  async function clear() {
    const d = await found();
    const [st] = await op(d, DELETE);
    if (st) throw words(st, "delete");
  }

  return { where, find, load, read, clear, missing };
}
