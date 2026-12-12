// SPDX-License-Identifier: MPL-2.0
// The trial that decides whether the Reels page cuts by words at all: a Whisper build with per-word times, run in a
// headless browser page as the page would run it (one thread, no cross-origin isolation, the sound at 16 kHz), on
// samples/stars.wav, its word starts set against the cuts samples/reels.json gave STARS offline.
// Pass: every word found, 12 of the 15 starts within 0.12 s, and the whole of it (the model read, the sound cut) in
// under 30 s on this computer.
//
// Run 2026-12-12 (Chromium headless, one thread, no SharedArrayBuffer): nothing passed, so the page has no "cut by
// words". Starts within 0.12 s of the 15, words found, the whole time:
//   transformers.js 4.3.2 (onnxruntime-web 1.31.0-dev), onnx-community *_timestamped, q8, its per-word times:
//     tiny.en 0 (14 found, 1.5 s)   tiny 0 (15, 1.5 s)   base.en 5 (15, 2.8 s)   base 3 (14, 2.8 s)
//     (every start late, by 0.1 to 0.8 s: the moment the word was heard, not where it begins)
//   whisper.cpp 1.9.6, ggml models, its word-level output (max_len 1, split on words):
//     tiny.en q5_1 10 (14, 3.2 s)   tiny q5_1 6 (11, 3.2 s)   base.en q5_1 5 (14, 6.7 s)   base q5_1 6 (15, 6.7 s)
//     tiny.en f16 3 (14, 5.7 s)   (a word starts where the one before it was said to end: early, by up to 0.56 s)
// Fast enough, all of them; the times are what fail.
//   cp tests/words_trial.mjs PLAYWRIGHT_DIR/ && node PLAYWRIGHT_DIR/words_trial.mjs DIR SAMPLES_DIR
// DIR: the runtime and the model, as fetched (nothing here fetches anything), one of two kinds:
//   transformers.js: transformers.min.js, one ort-wasm-simd-threaded*.wasm with its .mjs, and one folder holding the
//   model (config.json, tokenizer.json, onnx/encoder_model_quantized.onnx, onnx/decoder_model_merged_quantized.onnx, ...)
//   whisper.cpp: wcpp.mjs and wcpp.wasm (built with emcc, one thread, exporting w_init(model, size, aheads) and
//   w_run(pcm, n) -> JSON [{text, t0, t1, dtw}] a word; a wrapper of a few lines over whisper.h, not kept here since
//   nothing was found to ship) and one ggml-*.bin model
// SAMPLES_DIR: app/samples.
// The page is served by the test's own routes at http://127.0.0.1:9/ (nothing listens there); any other address is
// refused, counted and fails the trial. It has no Web MIDI: a real FM-1 may be on this computer.
import { chromium } from "playwright";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, extname } from "node:path";

const [DIR, SAMPLES] = process.argv.slice(2);
if (!DIR || !SAMPLES) { console.log("usage: node words_trial.mjs DIR SAMPLES_DIR"); process.exit(2); }
const files = readdirSync(DIR);
const wasm = files.find((f) => /^ort-wasm-simd-threaded.*\.wasm$/.test(f));
const ggml = files.find((f) => /^ggml-.*\.bin$/.test(f));
const kind = files.includes("transformers.min.js") ? "transformers.js" : files.includes("wcpp.mjs") ? "whisper.cpp" : "";
const model = kind === "whisper.cpp" ? ggml : files.find((f) => statSync(join(DIR, f)).isDirectory() && existsSync(join(DIR, f, "config.json")));
const parts = kind === "whisper.cpp" ? ["wcpp.mjs", "wcpp.wasm", ggml] : ["transformers.min.js", wasm, wasm && wasm.replace(/\.wasm$/, ".mjs"), model];
if (!kind || !model || parts.some((f) => !f || !files.includes(f))) {
  console.log("words_trial: DIR needs transformers.min.js, an ort-wasm-simd-threaded*.wasm with its .mjs and a model folder; or wcpp.mjs, wcpp.wasm and a ggml-*.bin");
  process.exit(2);
}
// whisper.cpp's alignment heads for its DTW times (whisper.h: WHISPER_AHEADS_TINY_EN = 3, TINY, BASE_EN, BASE)
const aheads = kind === "whisper.cpp" ? { "tiny.en": 3, tiny: 4, "base.en": 5, base: 6 }[(ggml.match(/^ggml-([a-z]+(?:\.en)?)/) || [])[1]] || 0 : 0;
const ref = JSON.parse(readFileSync(join(SAMPLES, "reels.json"), "utf8")).find((r) => r.name === "STARS");
const sizeOf = (p) => statSync(p).isDirectory() ? readdirSync(p).reduce((a, f) => a + sizeOf(join(p, f)), 0) : statSync(p).size;
const total = parts.reduce((a, f) => a + sizeOf(join(DIR, f)), 0);

const ORIGIN = "http://127.0.0.1:9";
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".onnx": "application/octet-stream", ".wav": "audio/wav", ".html": "text/html" };
const PAGE = `<!doctype html><meta charset="utf-8"><title>words trial</title><script type="module">
// the sound as the page holds it (48 kHz, mono), then at 16 kHz by the browser's resampler
async function sound() {
  const buf = await (await fetch("./stars.wav")).arrayBuffer();
  const ab = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(buf);
  const n = Math.ceil(ab.length * 16000 / 48000), ctx = new OfflineAudioContext(1, n, 16000), s = ctx.createBufferSource();
  s.buffer = ab; s.connect(ctx.destination); s.start();
  return (await ctx.startRendering()).getChannelData(0).slice();
}
window.trial = async (kind, modelName, wasmName, aheads) => {
  const out = { isolated: self.crossOriginIsolated, sab: typeof SharedArrayBuffer !== "undefined" };
  const pcm = await sound();
  if (kind === "whisper.cpp") {
    const t0 = performance.now();
    const make = (await import("./w/wcpp.mjs")).default;
    const m = await make({ locateFile: (f) => "./w/" + f, print: () => {}, printErr: () => {} });
    const bytes = new Uint8Array(await (await fetch("./w/" + modelName)).arrayBuffer());
    const at = m._malloc(bytes.length);
    m.HEAPU8.set(bytes, at);
    if (!m._w_init(at, bytes.length, aheads)) throw new Error("whisper.cpp did not take the model");
    const t1 = performance.now();
    const p = m._malloc(pcm.length * 4);
    m.HEAPF32.set(pcm, p >> 2);
    const words = JSON.parse(m.UTF8ToString(m._w_run(p, pcm.length)));
    const t2 = performance.now();
    return { ...out, load: (t1 - t0) / 1000, cut: (t2 - t1) / 1000, text: words.map((w) => w.text).join(""),
             chunks: words.map((w) => ({ text: w.text, timestamp: [w.t0, w.t1], dtw: w.dtw })) };
  }
  const { pipeline, env } = await import("./w/transformers.min.js");
  env.allowRemoteModels = false; env.allowLocalModels = true; env.useBrowserCache = false; env.useWasmCache = false;
  env.localModelPath = "/w/";                    // (a path, not an address: transformers.js looks for local files only so)
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = { wasm: "${ORIGIN}/w/" + wasmName, mjs: "${ORIGIN}/w/" + wasmName.replace(/\\.wasm$/, ".mjs") };
  const t0 = performance.now();
  const asr = await pipeline("automatic-speech-recognition", modelName, { dtype: { encoder_model: "q8", decoder_model_merged: "q8" }, device: "wasm" });
  const t1 = performance.now();
  const got = await asr(pcm, { return_timestamps: "word" });
  const t2 = performance.now();
  return { ...out, load: (t1 - t0) / 1000, cut: (t2 - t1) / 1000, text: got.text, chunks: got.chunks };
};
window.trialReady = true;
</script>`;

const browser = await chromium.launch();
const ctx = await browser.newContext();
await ctx.addInitScript(() => { delete Navigator.prototype.requestMIDIAccess; });
const outside = [], served = [];
await ctx.route("**/*", (route, req) => {
  const u = new URL(req.url());
  if (u.origin !== ORIGIN) { outside.push(req.url()); return route.abort(); }
  let body;
  if (u.pathname === "/" || u.pathname === "/trial.html") body = PAGE;
  else if (u.pathname === "/stars.wav") body = readFileSync(join(SAMPLES, "stars.wav"));
  else if (u.pathname.startsWith("/w/") && !u.pathname.includes("..")) {
    const p = join(DIR, decodeURIComponent(u.pathname.slice(3)));
    if (existsSync(p) && statSync(p).isFile()) body = readFileSync(p);
  }
  served.push(u.pathname + (body === undefined ? " (404)" : ""));
  if (body === undefined) return route.fulfill({ status: 404, body: "no" });
  return route.fulfill({ status: 200, contentType: TYPES[extname(u.pathname)] || "application/octet-stream", body });
});
const page = await ctx.newPage(), errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(ORIGIN + "/trial.html");
await page.waitForFunction(() => window.trialReady, null, { timeout: 30000 });
let r;
try { r = await page.evaluate(([k, m, w, a]) => window.trial(k, m, w, a), [kind, model, wasm, aheads]); }
catch (e) { r = { error: String(e).slice(0, 400) }; }
await browser.close();

// the model's words against the reference's, in order (the longest common run of words, spelt without case or marks)
const norm = (w) => w.toLowerCase().replace(/[^a-z0-9']/g, "");
const want = ref.words.map((w, i) => ({ w: norm(w), t: ref.slices[i] }));
const have = (r.chunks || []).map((c) => ({ w: norm(c.text), t: c.timestamp[0], e: c.timestamp[1], dtw: c.dtw, raw: c.text })).filter((c) => c.w);
const L = Array.from({ length: want.length + 1 }, () => new Array(have.length + 1).fill(0));
for (let i = want.length - 1; i >= 0; i--) for (let j = have.length - 1; j >= 0; j--)
  L[i][j] = want[i].w === have[j].w ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
const pairs = [];
for (let i = 0, j = 0; i < want.length && j < have.length;) {
  if (want[i].w === have[j].w) { pairs.push([i, j]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
}
const found = pairs.length, near = pairs.filter(([i, j]) => Math.abs(have[j].t - want[i].t) <= 0.12 + 1e-9).length;
const worst = pairs.reduce((a, [i, j]) => (Math.abs(have[j].t - want[i].t) > Math.abs(a.d) ? { d: have[j].t - want[i].t, w: ref.words[i] } : a), { d: 0, w: "" });
const secs = r.error ? Infinity : r.load + r.cut;
const pass = !r.error && found === want.length && near >= 12 && secs < 30 && outside.length === 0;

console.log(`model ${model}, runtime ${kind === "whisper.cpp" ? "whisper.cpp (wcpp.wasm)" : "transformers.min.js + " + wasm}, ${(total / 1e6).toFixed(1)} MB`);
if (r.error) console.log("error: " + r.error);
else {
  console.log(`crossOriginIsolated ${r.isolated}, SharedArrayBuffer ${r.sab ? "there" : "absent"}, one thread`);
  console.log(`text: ${JSON.stringify(r.text)}`);
  console.log("word        ref    got     diff   (its end" + (kind === "whisper.cpp" ? ", whisper.cpp's DTW time, not judged)" : ")"));
  for (let i = 0; i < want.length; i++) {
    const p = pairs.find(([a]) => a === i), h = p && have[p[1]];
    console.log(`${ref.words[i].padEnd(10)} ${want[i].t.toFixed(2).padStart(5)}  ${h ? h.t.toFixed(2).padStart(5) : "  -  "}  ${h ? (h.t - want[i].t >= 0 ? "+" : "") + (h.t - want[i].t).toFixed(2) + "  " + h.e.toFixed(2) + (h.dtw !== undefined ? "  " + h.dtw.toFixed(2) : "") : "missing"}`);
  }
  const extra = have.filter((_, j) => !pairs.some(([, b]) => b === j)).map((h) => `${h.raw.trim()}@${h.t.toFixed(2)}`);
  if (extra.length) console.log("words not in the reference: " + extra.join(" "));
  console.log(`read the model ${r.load.toFixed(1)} s, cut ${r.cut.toFixed(1)} s`);
}
if (outside.length) console.log("asked outside the page's own address (refused): " + outside.join(" "));
if (errors.length) console.log("page errors: " + errors.join(" | "));
if (served.some((s) => s.endsWith("(404)"))) console.log("asked for and not in DIR: " + served.filter((s) => s.endsWith("(404)")).join(" "));
console.log(`${pass ? "PASS" : "FAIL"} words_trial: ${found}/${want.length} words found, ${near} starts within 0.12 s, worst ${worst.w} ${worst.d >= 0 ? "+" : ""}${worst.d.toFixed(2)} s, ${Number.isFinite(secs) ? secs.toFixed(1) : "-"} s`);
process.exit(pass ? 0 : 1);
