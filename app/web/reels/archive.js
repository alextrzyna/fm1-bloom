// SPDX-License-Identifier: MPL-2.0
// The Reels page's archive: sound found on archive.org, as BLOOM's films were found in the Prelinger Archives there.
//   await search(words, page, wide, signal) -> [{id, title, year, licence, near}]  (and .total: how many there are in all)
//   await item(id) -> {id, title, year, licence, url, files: [{name, format, size, length}], media: file | null, transcript: name | null}
//   await transcript(id, name) -> [{t0, t1, text}]  (the item's .vtt: its words, timed)
//   await media(id, file, onProgress, signal) -> ArrayBuffer  (the whole file: archive.org sends no part of one)
// Every failure is an ArchiveError: its message is for the person, in words; `why` names the case (net, refused,
// odd, licence, big, stopped).
//
// Only items marked public domain (or CC0) are offered: the search asks archive.org for those, and every answer is
// checked again here, item by item, so an item without that mark is never listed whatever the search gave. Items with
// no licenseurl at all are left out too, even in the Prelinger Archives, where many are free but not marked.
//
// What archive.org is sent: the search words, an item's identifier, a file's name. Nothing else: no cookies
// (credentials "omit"), no referrer, no headers of the page's own. Search and item details answer any page
// (Access-Control-Allow-Origin: *); a file is fetched through /cors/ID/FILE, which does too (the plain /download/
// address sends the browser on to servers that do not). /cors/ ignores a request for part of a file, so the file is
// fetched whole: the page says its size first, and over TOO_BIG it is not fetched from here at all.
//
// Everything that comes back is someone else's: titles and words are plain text, cut to a length, and every answer
// (details, words, a file) is read no further than its cap, whatever size it said it was. window.reelsArchiveCaps
// ({json, words, media} in bytes), if set, is a test's smaller caps.

const HOST = "https://archive.org";
export const DETAILS = HOST + "/details/";
export const WARN_BIG = 60e6, TOO_BIG = 200e6;   // bytes: asked before fetching / not fetched from the page
const ROWS = 20, MOST_WORDS = 5e6, MOST_JSON = 20e6;
const SAFE = { credentials: "omit", referrerPolicy: "no-referrer", cache: "default" };
const cap = (k, v) => { const c = globalThis.reelsArchiveCaps; return c && c[k] > 0 ? c[k] : v; };
const FREE = "(licenseurl:*publicdomain* OR licenseurl:*zero*)";

export class ArchiveError extends Error {
  constructor(why, message) { super(message); this.why = why; }
}

// an identifier as archive.org makes them (letters, digits, . _ -), or null
export const goodId = (id) => (typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(id) ? id : null);
// a licenseurl that marks public domain or CC0, written as archive.org writes them (an address in capitals is not
// taken: none of archive.org's is, and the check stays one plain rule)
export const isFree = (u) => typeof u === "string" && u.length < 200 && /^https?:\/\/creativecommons\.org\/(licenses\/publicdomain|publicdomain\/(mark|zero))(\/|$)/.test(u);
// an item's licenseurl field -> the licence, if it is free: a list only if every one in it is
const freeLicence = (v) => {
  const all = Array.isArray(v) ? v : [v];
  return all.length > 0 && all.length <= 8 && all.every(isFree) ? all[0] : "";
};
// the licence in a word or two
export const licenceWord = (u) => (/\/publicdomain\/zero(\/|$)/.test(u) ? "CC0" : "Public domain");

const text = (v, most = 300) => {                 // a field as plain text: the first of a list, cut, no control characters
  if (Array.isArray(v)) v = v[0];
  return typeof v === "string" || typeof v === "number" ? String(v).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, most) : "";
};
const yearOf = (d) => (text(d.year).match(/\b(1[89]|20)\d\d\b/) || text(d.date).match(/\b(1[89]|20)\d\d\b/) || [""])[0];
const fileUrl = (id, name) => `${HOST}/cors/${encodeURIComponent(id)}/${name.split("/").map(encodeURIComponent).join("/")}`;

async function get(url, what, signal) {
  let res;
  try { res = await fetch(url, { ...SAFE, signal }); }
  catch (e) {
    if (e.name === "AbortError") throw new ArchiveError("stopped", "Stopped.");
    throw new ArchiveError("net", `archive.org could not be reached for ${what} (this computer is offline, or archive.org is busy).`);
  }
  if (!res.ok) throw new ArchiveError("refused", `archive.org did not send ${what} (it answered ${res.status}).`);
  return res;
}
// an answer's bytes, read no further than `most`: refused (by tooMuch()) as soon as its length says more, or as it
// comes; into one buffer from the start when its length is said (no parts and a copy of them at once)
async function capped(res, most, tooMuch, onProgress = () => {}, signal) {
  const said = +res.headers.get("content-length") || 0;
  if (said > most) throw tooMuch();
  const rd = res.body.getReader();
  let b = new Uint8Array(said || 65536), got = 0;
  onProgress(0, said);
  try {
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      if (got + value.length > most) { rd.cancel().catch(() => {}); throw tooMuch(); }
      if (got + value.length > b.length) {          // (no length said, or a wrong one: room made as it comes)
        const n = new Uint8Array(Math.min(most, Math.max(2 * b.length, got + value.length)));
        n.set(b.subarray(0, got)); b = n;
      }
      b.set(value, got); got += value.length;
      onProgress(got, said);
    }
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    if (e.name === "AbortError" || (signal && signal.aborted)) throw new ArchiveError("stopped", "Stopped.");
    throw new ArchiveError("net", "It stopped coming from archive.org part of the way.");
  }
  return got === b.length ? b : b.slice(0, got);
}
async function json(url, what, signal) {
  const res = await get(url, what, signal);
  const b = await capped(res, cap("json", MOST_JSON), () => new ArchiveError("odd", `archive.org sent too much for ${what}.`), undefined, signal);
  try { return JSON.parse(new TextDecoder().decode(b)); }
  catch (e) { throw new ArchiveError("odd", `archive.org's answer for ${what} could not be read.`); }
}

// The words are looked for in what describes an item: its title, subjects, description, maker and (the Prelinger
// Archives' films have one) shot list. Not as bare words: archive.org then looks in everything it holds about an item,
// its visitors' reviews too, and a film about posture is found for "stars" because someone gave it five. Named like
// this archive.org matches a word exactly, so each is asked for with its plural or singular too.
const FIELDS = [["title", ""], ["subject", "Subject"], ["description", "Description"], ["creator", "Made by"], ["shotlist", "Shot list"]];
const forms = (w) => [w, /[^s]s$/i.test(w) && w.length > 3 ? w.slice(0, -1) : w + (/(s|x|ch|sh)$/i.test(w) ? "es" : "s")];
const wordsOf = (words) => String(words).replace(/[^\p{L}\p{N}' -]+/gu, " ").slice(0, 200).split(" ")
  .map((w) => w.replace(/^['-]+|['-]+$/g, "")).filter(Boolean).slice(0, 8);
// the question put to archive.org ("" with no words): every word in one of the fields, in the Prelinger Archives or
// (wide) all of archive.org's films and sound, marked free
export function query(words, wide = false) {
  const ws = wordsOf(words);
  if (!ws.length) return "";
  const one = (w) => { const v = `(${forms(w).map((f) => `"${f}"`).join(" OR ")})`; return `(${FIELDS.map(([f]) => `${f}:${v}`).join(" OR ")})`; };
  return `${ws.map(one).join(" AND ")} AND ${wide ? "mediatype:(movies OR audio)" : "collection:prelinger"} AND ${FREE}`;
}
// a field as its words: a list joined, tags and line breaks out, cut
const plain = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string" || typeof x === "number").join(" · ").slice(0, 60000)
  .replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&")
  .replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
// where a result has the words, when its title does not show it: {label, before, word, after}, a few words either
// side of the first word the title lacks; null when the title has them all (or they are nowhere to be shown)
function near(d, ws) {
  const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const res = ws.map((w) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${forms(w).sort((x, y) => y.length - x.length).map(esc).join("|")})(?![\\p{L}\\p{N}])`, "iu"));
  const title = plain(d.title), lacks = res.filter((re) => !re.test(title));
  for (const re of lacks) for (const [f, label] of FIELDS.slice(1)) {
    const t = plain(d[f]), m = re.exec(t);
    if (!m) continue;
    let a = Math.max(0, m.index - 70), b = Math.min(t.length, m.index + m[0].length + 90);
    if (a > 0) a = t.indexOf(" ", a) + 1 || a;
    if (b < t.length) b = t.lastIndexOf(" ", b) > m.index + m[0].length ? t.lastIndexOf(" ", b) : b;
    return { label, before: (a > 0 ? "…" : "") + t.slice(a, m.index), word: m[0], after: t.slice(m.index + m[0].length, b) + (b < t.length ? "…" : "") };
  }
  return null;
}

// words -> the free items that have them, 20 a page (page from 1), the most fetched first: [{id, title, year, licence,
// near}] (near: see above)
export async function search(words, page = 1, wide = false, signal) {
  const q = query(words, wide), ws = wordsOf(words);
  if (!q) return Object.assign([], { total: 0 });
  const p = new URLSearchParams({ q });
  for (const f of ["identifier", "title", "year", "date", "licenseurl", "subject", "description", "creator", "shotlist"]) p.append("fl[]", f);
  p.append("sort[]", "downloads desc");
  p.set("rows", String(ROWS)); p.set("page", String(Math.max(1, page | 0))); p.set("output", "json");
  const a = await json(`${HOST}/advancedsearch.php?${p}`, "the search", signal);
  const docs = a && a.response && Array.isArray(a.response.docs) ? a.response.docs : null;
  if (!docs) throw new ArchiveError("odd", "archive.org's answer to the search could not be read.");
  const out = [];
  for (const d of docs) {
    const id = goodId(d && d.identifier), licence = freeLicence(d && d.licenseurl);
    if (id && licence) out.push({ id, title: text(d.title) || id, year: yearOf(d), licence, near: near(d, ws) });
  }
  const total = Number.isFinite(a.response.numFound) ? a.response.numFound : out.length;
  return Object.assign(out, { total, more: page * ROWS < total });
}

const AUDIO = /\.(mp3|ogg|oga|opus|flac|wav)$/i, FILM = /\.(ogv|mp4)$/i;

// an item's details: its files, the one to fetch for its sound (the smallest sound file; else the smallest film), its
// transcript (a .vtt) if it has one. Refused in words if it is not marked free.
export async function item(id) {
  if (!goodId(id)) throw new ArchiveError("odd", "That is not an archive.org item.");
  const a = await json(`${HOST}/metadata/${encodeURIComponent(id)}`, "the item's details");
  const m = a && typeof a.metadata === "object" && a.metadata ? a.metadata : null;
  if (!m || !Array.isArray(a.files)) throw new ArchiveError("odd", "archive.org has no details of that item.");
  const licence = freeLicence(m.licenseurl);
  if (!licence) throw new ArchiveError("licence", "That item is not marked public domain on archive.org, so it is not offered here.");
  const files = [];
  for (const f of a.files.slice(0, 2000)) {
    const name = text(f && f.name, 400), size = Number(text(f && f.size, 20)), length = stamp(text(f && f.length, 20) || "x");
    if (name && !name.includes("..")) files.push({ name, format: text(f.format, 60), size: Number.isFinite(size) && size >= 0 ? size : null,
                                                    length: length > 0 ? length : null });
  }
  const smallest = (re) => files.filter((f) => re.test(f.name)).sort((x, y) => (x.size ?? Infinity) - (y.size ?? Infinity))[0] || null;
  const vtt = files.find((f) => /\.vtt$/i.test(f.name) && !(f.size > MOST_WORDS));
  return { id, title: text(m.title) || id, year: yearOf(m), licence, url: DETAILS + id, files,
           media: smallest(AUDIO) || smallest(FILM), transcript: vtt ? vtt.name : null };
}

const stamp = (s) => {                            // "01:02:03.456" or "02:03.456" -> seconds
  const p = s.trim().replace(",", ".").split(":").map(Number);
  return p.some((v) => !Number.isFinite(v)) ? NaN : p.reduce((a, v) => a * 60 + v, 0);
};

// a WebVTT file's cues, in order, as plain text (its tags taken out)
export function parseVtt(src) {
  const out = [], lines = String(src).replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length && out.length < 20000; i++) {
    const m = lines[i].match(/^\s*([\d:.,]+)\s+-->\s+([\d:.,]+)/);
    if (!m) continue;
    const t0 = stamp(m[1]), t1 = stamp(m[2]), words = [];
    while (i + 1 < lines.length && lines[i + 1].trim() !== "") words.push(lines[++i]);
    const t = words.join(" ").replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
    if (Number.isFinite(t0) && t1 > t0 && t) out.push({ t0, t1, text: t });
  }
  return out;
}

export async function transcript(id, name) {
  const res = await get(fileUrl(id, name), "the item's words");
  const b = await capped(res, cap("words", MOST_WORDS), () => new ArchiveError("odd", "The item's words are too long to read here."));
  return parseVtt(new TextDecoder().decode(b));
}

// a file's bytes, whole, with onProgress(got, of) as they come; stopped by `signal` (an AbortController's). Refused
// over TOO_BIG (or `limit`, if less), before and while it comes (a size that was not said, or not true, is found out
// on the way).
export async function media(id, file, onProgress = () => {}, signal, limit = Infinity) {
  const most = Math.min(cap("media", TOO_BIG), limit), big = () => new ArchiveError("big", `${file.name} is too big to fetch here.`);
  if (file.size > most) throw big();
  const res = await get(fileUrl(id, file.name), file.name, signal);
  const b = await capped(res, most, big, (got, of) => onProgress(got, of || file.size || 0), signal);
  return b.buffer;
}
