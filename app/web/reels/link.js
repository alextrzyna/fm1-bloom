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
// none, nomidi, denied, other, two, old, big, refused, ended, dropped, flash, odd).
//
// The waits: a request is given 3 s before it is sent again, three times in all (the companion page gives 1 s), so a
// data frame or a commit lost is sent again within the FM-1's five seconds (a commit needs a few hundred
// milliseconds: TAPE checks the whole bank). A begin is answered only once the FM-1 has erased the sectors the bank
// will cover (up to 38: about a second expected), and is given twice as long; a begin sent again while it erases is
// harmless (the same begin answers where the write stands). So silence costs at most 18 s at a begin, 9 s at a data
// frame and 9 s at the commit before the page says so. window.reelsLinkMs, if set, is a test's shorter wait.
import { Companion, CompanionError, findCompanions, crc32 } from "../companion/companion.js";
import { bankRoom } from "./bank.js";

const READ = 1, SUM = 2, BEGIN = 3, DATA = 4, COMMIT = 5, DELETE = 6, CHUNK = 512, STUCK = 4;
const WAIT = () => globalThis.reelsLinkMs || 3000, BEGIN_WAIT = 2, TRIES = 3;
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
      if (e instanceof CompanionError && e.code !== "silent")   // (an answer that came in wrong)
        throw new LinkError("dropped", `Some bytes were damaged on the way from ${the}. Try again.`);
      throw dropped();
    }
  }
  let loading = false, starting = false;         // (what "stopped answering" means depends on them)
  const dropped = () => starting ? new LinkError("dropped",
    `${The} did not answer when the load began, so nothing on it changed by this try. ` +
      (where === "emu" ? "Keep its tab open and switched on, and try again." : "Check its USB cable and try again.")) :
    new LinkError("dropped", where === "emu" ?
    `The emulator stopped answering${loading ? " partway through the load" : ""}. Keep its tab open and switched on, and try again.` :
    loading ? "The FM-1 stopped answering partway through the load. Five seconds after it last heard from this page it gives up the load, " +
      "and then has no reels of yours until they are loaded again. Check its USB cable and try again." :
      "The FM-1 stopped answering. Check its USB cable and try again.");
  // the write gone on the FM-1 while it came (switched off and on with the cable in, or a begin or delete from another
  // page or tool): what came is erased
  const ended = () => new LinkError("ended", `${The} ended the load partway (switched off and on, or another page or tool used it), ` +
    `so it has no reels of yours now. Try again.`);
  // the load given up on the FM-1 a second time (its five seconds passed): the link, not its memory
  const gaveUp = () => new LinkError("dropped", `The link to ${the} dropped while the reels went, and ${the} gave up the load, ` +
    `so it has no reels of yours now. ${where === "emu" ? "Keep its tab open and switched on" : "Check its USB cable"}, and try again.`);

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
      case 7: return new LinkError("dropped", `The link to ${the} dropped partway, and ${the} may have no reels of yours now. Try again.`);
      default: return new LinkError("odd", `${The} did not understand this page (its answer was ${st}). Update BLOOM, and this page (reload it).`);
    }
  }

  // BLOOM on the other end, its file of reels: {name, room, size}, or null when nothing answers
  async function find() {
    const a = await access();
    const found = (await findCompanions(a)).filter((f) => (where === "emu") === isEmu(f));
    if (!found.length) return null;
    const blooms = found.filter((x) => x.hello.name === "BLOOM"), f = blooms[0];
    if (!f) throw new LinkError("other", `${The} runs ${found[0].hello.name}, not BLOOM. Install BLOOM on it to load reels.`);
    if (blooms.length > 1) throw new LinkError("two", where === "emu" ?
      "Two emulators are open in this browser. Close all but one, and try again." :
      `Two FM-1s with BLOOM answered (${blooms.map((x) => x.name).join(" and ")}). Unplug the one you do not mean, and try again.`);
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
  async function begin(d, body, first) {         // (its erase: waited for longer)
    d.c.timeout = BEGIN_WAIT * WAIT();
    starting = first;
    try { return await op(d, BEGIN, body); } finally { d.c.timeout = WAIT(); starting = false; }
  }
  // the commit, sent up to three times by hand: [status, the try that was answered (0: the first)]
  async function commit(d) {
    d.c.tries = 1;
    try {
      for (let t = 0; ; t++) {
        try { return [(await op(d, COMMIT))[0], t]; }
        catch (e) { if (e.why !== "dropped" || t === TRIES - 1) throw e; }
      }
    } finally { d.c.tries = TRIES; }
  }

  // the bank, whole: begin (it resumes a write cut short), the data in order, commit; onProgress(bytes gone, all).
  // The FM-1 ends a load five seconds after its last frame and erases what came, but the platform still offers to
  // resume the write: its first data frame is then refused (6); so is a commit after a resumed begin, or one that
  // came only on a second try (its first frame lost, the five seconds gone meanwhile). A write that ended on the FM-1
  // otherwise (switched off and on) answers a frame with 7 and next 0. Each of those begins once more from the start,
  // once; a frame that does not move the write on, a few times over, ends it. A 6 at the commit is the bank refused
  // only when it answered the first try after a fresh begin.
  async function load(bytes, onProgress) {
    const d = await found();
    if (bytes.length > d.room) throw words(4, "", bytes.length);
    const crc = crc32(bytes), n = bytes.length;
    loading = true;
    try {
      for (let again = false; ; again = true) {
        let [st, b] = await begin(d, [...p32(n), ...p32(crc)], !again);
        if (st) throw words(st, "begin", n);
        let next = u32(b, 0), stuck = 0, gone = false;
        const resumed = next > 0;
        if (onProgress) onProgress(next, n);
        while (next < n) {
          const at = next;
          [st, b] = await op(d, DATA, [...p32(at), ...bytes.subarray(at, at + CHUNK)]);
          const now = b.length >= 4 ? u32(b, 0) : 0;
          if (st === 6 || (st === 7 && now === 0)) {
            if (again) throw st === 6 ? gaveUp() : ended();
            gone = true;
            break;
          }
          if ((st && st !== 7) || b.length < 4) throw words(st, "data", n);
          stuck = now > at ? 0 : stuck + 1;      // (7: it says where it stands, and it goes on from there)
          if (stuck >= STUCK) throw ended();
          next = now;
          if (onProgress) onProgress(next, n);
        }
        if (gone) continue;
        let t;
        [st, t] = await commit(d);
        if (st === 6 && (resumed || t > 0)) {
          if (!again) continue;
          throw gaveUp();
        }
        if (st === 7) {                          // (sent again, its first answer lost: the FM-1's sum says if it took it)
          const [s2, b2] = await op(d, SUM);
          if (!s2 && u32(b2, 0) === n && u32(b2, 4) === crc) return;
        }
        if (st) throw words(st, "commit", n);
        return;
      }
    } finally { loading = false; }
  }

  // a read's status in words
  function readWords(st) {
    switch (st) {
      case 1: case 2: return words(st);
      case 3: return new LinkError("old", `${The} does not let its reels be read. Update BLOOM from the Install page.`);
      case 4: return new LinkError("dropped", `The reels on ${the} changed while they were being read. Try again.`);
      case 6: return new LinkError("flash", `${The} could not read its memory. Try again; if it happens again, switch it off and on.`);
      default: return words(st);
    }
  }
  const damaged = () => new LinkError("dropped", `Some bytes were damaged on the way from ${the}. Try again.`);

  // the bank as it is on the other end, checked against its CRC-32 there; empty when it has none
  async function read(onProgress) {
    const d = await found();
    if (!d.size) return new Uint8Array(0);
    let [st, b] = await op(d, SUM);
    if (st) throw readWords(st);
    const n = u32(b, 0), crc = u32(b, 4);
    if (n > Math.max(d.room, bankRoom(true)))
      throw new LinkError("odd", `${The} says its reels take ${fmt(n)} bytes, more than a bank of reels can: they were not read. Update BLOOM.`);
    const data = new Uint8Array(n);
    for (let at = 0; at < n;) {
      [st, b] = await op(d, READ, [...p32(at), 0, 1]);   // (256 bytes a time)
      if (st) throw readWords(st);
      if (b.length <= 4) throw damaged();
      if (u32(b, 0) === at) {
        const k = Math.min(b.length - 4, n - at);
        data.set(b.subarray(4, 4 + k), at);
        at += k;
      }
      if (onProgress) onProgress(at, n);
    }
    if (crc32(data) !== crc) throw damaged();
    return data;
  }

  async function clear() {
    const d = await found();
    const [st] = await op(d, DELETE);
    if (st) throw words(st, "delete");
  }

  return { where, find, load, read, clear, missing };
}
