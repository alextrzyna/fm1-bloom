// SPDX-License-Identifier: MPL-2.0
// The Reels page's archive: sound found on archive.org, as BLOOM's films were found in the Prelinger Archives there.
//   await search(words, page, wide) -> [{id, title, year, licence}]  (and .total: how many there are in all)
//   await item(id) -> {id, title, year, licence, url, files: [{name, format, size}], media: file | null, transcript: name | null}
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
// Everything that comes back is someone else's: titles and words are plain text, cut to a length, and a file is read
// no further than its size allows.

const HOST = "https://archive.org";
export const DETAILS = HOST + "/details/";
export const WARN_BIG = 60e6, TOO_BIG = 200e6;   // bytes: asked before fetching / not fetched from the page
const ROWS = 20, MOST_WORDS = 5e6, MOST_JSON = 20e6;
const SAFE = { credentials: "omit", referrerPolicy: "no-referrer", cache: "default" };
const FREE = "(licenseurl:*publicdomain* OR licenseurl:*zero*)";

export class ArchiveError extends Error {
  constructor(why, message) { super(message); this.why = why; }
}

// an identifier as archive.org makes them (letters, digits, . _ -), or null
export const goodId = (id) => (typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(id) ? id : null);
// a licenseurl that marks public domain or CC0
export const isFree = (u) => typeof u === "string" && u.length < 200 && /^https?:\/\/creativecommons\.org\/(licenses\/publicdomain|publicdomain\/(mark|zero))\b/.test(u);
// the licence in a word or two
export const licenceWord = (u) => (/\/zero\//.test(u) ? "CC0" : "Public domain");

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
async function json(url, what) {
  const res = await get(url, what), n = +res.headers.get("content-length");
  if (n > MOST_JSON) throw new ArchiveError("odd", `archive.org sent too much for ${what}.`);
  try { return await res.json(); }
  catch (e) { throw new ArchiveError("odd", `archive.org's answer for ${what} could not be read.`); }
}

// words -> the free items they find, 20 a page (page from 1); the Prelinger Archives only, or (wide) all of
// archive.org's films and sound
export async function search(words, page = 1, wide = false) {
  const w = String(words).replace(/[^\p{L}\p{N}' -]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!w) return Object.assign([], { total: 0 });
  const q = `(${w}) AND ${wide ? "mediatype:(movies OR audio)" : "collection:prelinger"} AND ${FREE}`;
  const p = new URLSearchParams({ q });
  for (const f of ["identifier", "title", "year", "date", "licenseurl"]) p.append("fl[]", f);
  p.set("rows", String(ROWS)); p.set("page", String(Math.max(1, page | 0))); p.set("output", "json");
  const a = await json(`${HOST}/advancedsearch.php?${p}`, "the search");
  const docs = a && a.response && Array.isArray(a.response.docs) ? a.response.docs : null;
  if (!docs) throw new ArchiveError("odd", "archive.org's answer to the search could not be read.");
  const out = [];
  for (const d of docs) {
    const id = goodId(d && d.identifier), licence = text(d && d.licenseurl, 200);
    if (id && isFree(licence)) out.push({ id, title: text(d.title) || id, year: yearOf(d), licence });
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
  const licence = text(m.licenseurl, 200);
  if (!isFree(licence)) throw new ArchiveError("licence", "That item is not marked public domain on archive.org, so it is not offered here.");
  const files = [];
  for (const f of a.files.slice(0, 2000)) {
    const name = text(f && f.name, 400), size = Number(text(f && f.size, 20));
    if (name && !name.includes("..")) files.push({ name, format: text(f.format, 60), size: Number.isFinite(size) && size >= 0 ? size : null });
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
  if (+res.headers.get("content-length") > MOST_WORDS) throw new ArchiveError("odd", "The item's words are too long to read here.");
  return parseVtt((await res.text()).slice(0, MOST_WORDS));
}

// a file's bytes, whole, with onProgress(got, of) as they come; stopped by `signal` (an AbortController's). Refused
// over TOO_BIG, before and while it comes (a size that was not said, or not true, is found out on the way).
export async function media(id, file, onProgress = () => {}, signal) {
  if (file.size > TOO_BIG) throw new ArchiveError("big", `${file.name} is too big to fetch here.`);
  const res = await get(fileUrl(id, file.name), file.name, signal);
  const of = +res.headers.get("content-length") || file.size || 0;
  if (of > TOO_BIG) throw new ArchiveError("big", `${file.name} is too big to fetch here.`);
  const parts = [], rd = res.body.getReader();
  let got = 0;
  onProgress(0, of);
  try {
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      parts.push(value); got += value.length;
      if (got > TOO_BIG) { rd.cancel(); throw new ArchiveError("big", `${file.name} is too big to fetch here.`); }
      onProgress(got, of);
    }
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    if (e.name === "AbortError" || (signal && signal.aborted)) throw new ArchiveError("stopped", "Stopped.");
    throw new ArchiveError("net", `${file.name} stopped coming from archive.org part of the way.`);
  }
  const b = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { b.set(p, at); at += p.length; }
  return b.buffer;
}
