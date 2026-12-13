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
// data frame or a commit lost once is sent again within the FM-1's five seconds (a commit needs a few hundred
// milliseconds: TAPE checks the whole bank). A begin is answered only once the FM-1 has erased the sectors the bank
// will cover (up to 38: about a second expected): it is given 3.5 s a send, five sends, as a begin sent again while
// it erases is harmless (the same begin answers where the write stands). So silence costs at most 9 s at the delete,
// 17.5 s at a begin, 9 s at a data frame and 9 s at the commit before the page says so. window.reelsLinkMs, if set, is
// a test's shorter wait (every time here scales with it).
//
// A load is a delete, a begin, the data, a commit. The delete is there for what it ends: the platform keeps a write
// open to be resumed by the same begin, but the FM-1 gives a load up (and has no reels then) five seconds after the
// last byte it wrote, and nothing in a begin's answer tells a write resumed from one started. After a delete answered
// 0 there is no write, so the begin starts one anew, whatever went before: a load never meets what an earlier one left.
// A 6 from the FM-1 then means "I gave up this load" (its five seconds), "the bank does not check" (TAPE's rules) or
// "my memory refused". One rule tells them apart: a pass is CLEAN when its begin, each data frame and its commit were
// answered on their first send and no two answers came 4 s or more apart, so the FM-1 cannot have given it up. Only
// the commit's 6 at the end of a clean pass is "checked the bank and refused it". Any other 6, a write gone on the
// FM-1 (7 with next 0: switched off and on, another page or tool), or a commit out of order whose bank is not there
// (7, and its sum does not match), brings the whole load once more from its delete; the same a second time is said:
// the memory for a data 6 on a clean pass, else that the FM-1 gave the load up or ended it. A commit's 7 whose sum
// does match is the bank loaded, its answer lost. Frames that do not move the write on stop it. Walked through (5 s:
// the FM-1's five seconds, counted from the begin's answer and from each frame written; a frame sent again is sent
// 3 s after the last, so the second send is inside them and the third is not):
//   what happens                                   what the person reads                       what the FM-1 holds
//   all well (a clean pass)                        Loaded N reels                              the new reels
//   the delete never answered (cable out)          did not answer; may still have its old      its old reels, or none
//                                                  reels, or none: Read from shows which       (if it heard)
//   the delete's answer lost once or twice         Loaded (a delete again changes nothing)     the new reels
//   the begin unheard (up to four times), or its   Loaded (the begin again answers the same)   the new reels
//     answer lost once
//   the begin's answer lost twice or more          Loaded, at the second go (6 in the data)    the new reels
//   the begin never answered                       stopped answering; it has none of your      none (the delete)
//                                                  reels
//   a data frame unheard once, or its answer       Loaded (sent again: not written twice)      the new reels
//     lost once
//   a data frame unheard twice, or its answer      Loaded, at the second go (6 in the data,    the new reels
//     lost twice (the last frame's too)            or at the commit of a pass not clean)
//   a data frame never heard (three sends)         stopped answering; gives up after 5 s and   none
//                                                  then has none of your reels
//   the commit unheard once                        Loaded                                      the new reels
//   the commit unheard twice                       Loaded, at the second go (its 6 ends a      the new reels
//                                                  pass that was not clean)
//   the commit never heard                         stopped answering; has none of your reels   none
//   the commit's answer lost                       Loaded (7 on the next send; the sum is it)  the new reels
//   the commit's answer lost, the sum unanswered   stopped answering at the end: may have      the new reels, or none
//                                                  loaded them, or none; Read from shows which
//   a refusal's answer lost (7; no such sum)       at the second go: refused, or Loaded        none, or the new reels
//   switched off and on mid-load (7, next 0)       Loaded, at the second go; "ended" if it     the new reels, or none
//                                                  happens again
//   6 at both goes, either pass not clean          the link dropped and it gave up the load    none
//   a bank TAPE refuses (clean pass, commit 6)     checked the bank and refused it             none
//   its memory refuses (6 in the data, twice,      could not keep the reels in its memory      none
//     the second pass clean)
//   Load pressed again after any stop above        as a first load: the delete ends what was   as above
//                                                  left, and the begin starts anew
import { Companion, CompanionError, findCompanions, crc32 } from "../companion/companion.js";
import { bankRoom } from "./bank.js?v=0.7";

const READ = 1, SUM = 2, BEGIN = 3, DATA = 4, COMMIT = 5, DELETE = 6, CHUNK = 512, STUCK = 4;
const WAIT = () => globalThis.reelsLinkMs || 3000, TRIES = 3;
const BEGIN_WAIT = () => WAIT() * 7 / 6, BEGIN_TRIES = 5, GAP = () => WAIT() * 4 / 3;   // (3.5 s, five sends; 4 s)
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
    `${The} did not answer when the load began. It may still have its old reels, or none: press Read from ${the} to ` +
      `see what it holds. ${where === "emu" ? "Keep its tab open and switched on" : "Check its USB cable"}, and try again.`) :
    new LinkError("dropped", where === "emu" ?
    `The emulator stopped answering${loading ? " partway through the load" : ""}. Keep its tab open and switched on, and try again.` :
    loading ? "The FM-1 stopped answering partway through the load. Five seconds after it last heard from this page it gives up the load, " +
      "and then has no reels of yours until they are loaded again. Check its USB cable and try again." :
      "The FM-1 stopped answering. Check its USB cable and try again.");
  // the commit answered out of order (7) and then the sum unanswered: the bank may be there or not
  const unsure = () => new LinkError("dropped", `${The} stopped answering at the very end of the load: it may have ` +
    `loaded your reels, or may have none of yours. Press Read from ${the} to see what it holds. ` +
    `${where === "emu" ? "Keep its tab open and switched on" : "Check its USB cable"}, and try again if they are not there.`);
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
  // one request of a load, sent up to `tries` times by hand (the client's own resending off), each given `wait`:
  // [status, the answer]. pass.clean stays true only while each is answered on its first send and within GAP of the
  // answer before it (the rule above)
  async function step(d, o, body, pass, wait = WAIT(), tries = TRIES) {
    d.c.tries = 1;
    d.c.timeout = wait;
    try {
      for (let t = 0; ; t++) {
        try {
          const r = await op(d, o, body), now = performance.now();
          if (t > 0 || now - pass.at >= GAP()) pass.clean = false;
          pass.at = now;
          return r;
        } catch (e) { if (e.why !== "dropped" || t === tries - 1) throw e; }
      }
    } finally { d.c.tries = TRIES; d.c.timeout = WAIT(); }
  }

  // one go at the bank, from its delete to its commit (the header: why the delete, and the rule for a 6). Nothing
  // when the bank is loaded; or, when the FM-1 gave the load up, lost the write or refused in the data, the error to
  // say if that ends the second go too. Whatever else stops it is thrown
  async function pass(d, bytes, crc, onProgress, first) {
    const n = bytes.length, p = { clean: true };
    let st, b;
    starting = first;                            // (only here may the FM-1 still have its old reels)
    try { [st] = await step(d, DELETE, [], {}); }
    finally { starting = false; }
    if (st) throw words(st, "begin", n);
    p.at = performance.now();
    [st] = await step(d, BEGIN, [...p32(n), ...p32(crc)], p, BEGIN_WAIT(), BEGIN_TRIES);
    if (st) {                                    // (its reels were cleared a moment ago)
      const e = words(st, "begin", n);
      e.message += ` ${The} has no reels of yours now.`;
      throw e;
    }
    if (onProgress) onProgress(0, n);
    for (let next = 0, stuck = 0; next < n;) {
      [st, b] = await step(d, DATA, [...p32(next), ...bytes.subarray(next, next + CHUNK)], p);
      const now = b.length >= 4 ? u32(b, 0) : 0;
      if (st === 7 && now === 0) return ended();
      if (st === 6) return p.clean ? words(6, "data") : gaveUp();
      if ((st && st !== 7) || b.length < 4) throw words(st, "data", n);
      stuck = now > next ? 0 : stuck + 1;        // (7: it says where it stands, and it goes on from there)
      if (stuck >= STUCK) throw ended();
      next = now;
      if (onProgress) onProgress(next, n);
    }
    [st] = await step(d, COMMIT, [], p);
    if (st === 7) {                              // (out of order: sent again, its first answer lost, or the write gone)
      let s2, b2;
      try { [s2, b2] = await op(d, SUM); }
      catch (e) { throw e instanceof LinkError && e.why === "dropped" ? unsure() : e; }
      return !s2 && u32(b2, 0) === n && u32(b2, 4) === crc ? undefined : words(7);
    }
    if (st === 6 && !p.clean) return gaveUp();
    if (st) throw words(st, "commit", n);
  }

  // the bank, whole; onProgress(bytes gone, all). A go that the FM-1 gave up is made once more, from the start
  async function load(bytes, onProgress) {
    const d = await found();
    if (bytes.length > d.room) throw words(4, "", bytes.length);
    const crc = crc32(bytes);
    loading = true;
    try {
      const stop = await pass(d, bytes, crc, onProgress, true) && await pass(d, bytes, crc, onProgress, false);
      if (stop) throw stop;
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
