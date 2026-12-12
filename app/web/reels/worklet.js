// SPDX-License-Identifier: MPL-2.0
// The Reels page's two audio processors.
//
// "reels-preview": tape.wasm (dsp/tape.c and preview.c) playing as the FM-1 does. It makes the FM-1's samples, at its
// rate (44,117.6 Hz) and in its blocks of 256, and they are taken to the browser's rate by a straight line between
// neighbours (as a DAC's output is resampled by any recording of it: the samples themselves are the FM-1's). Messages:
// {type: "load", wasm (bytes)}, {type: "bank", bytes}, {type: "on", reel, note, vel}, {type: "off", note},
// {type: "set", what, v}, {type: "reset"}.
//
// "reels-rec": the microphone's samples, posted to the page in pieces as they come.

const FM1_RATE = 44117.6, BLOCK = 256;

class Preview extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ex = null;
    this.blk = null;
    this.j = BLOCK;
    this.s0 = 0; this.s1 = 0; this.phase = 0;
    this.step = FM1_RATE / sampleRate;
    this.waiting = [];                             // messages that came before the wasm
    this.port.onmessage = (e) => this.take(e.data);
  }
  async take(m) {
    if (m.type === "load") {
      const stub = new Proxy({}, { get: () => () => 0 });
      const { instance } = await WebAssembly.instantiate(m.wasm, { env: stub, wasi_snapshot_preview1: stub });
      this.ex = instance.exports;
      if (this.ex._initialize) this.ex._initialize();
      this.out = this.ex.pv_scratch(4 * BLOCK);
      const w = this.waiting;
      this.waiting = [];
      w.forEach((x) => this.take(x));
      return;
    }
    if (!this.ex) { this.waiting.push(m); return; }
    const ex = this.ex;
    if (m.type === "bank") {
      const p = ex.pv_scratch(m.bytes.length);
      new Uint8Array(ex.memory.buffer, p, m.bytes.length).set(m.bytes);
      ex.pv_bank(p, m.bytes.length);
    } else if (m.type === "on") ex.pv_on(m.reel, m.note, m.vel);
    else if (m.type === "off") ex.pv_off(m.note);
    else if (m.type === "set") ex.pv_set(m.what, m.v);
    else if (m.type === "reset") ex.pv_reset();
  }
  next() {                                         // the FM-1's next sample: a block of 256 rendered when one runs out
    if (this.j >= BLOCK) {
      this.ex.pv_render(this.out, BLOCK);
      this.blk = new Float32Array(this.ex.memory.buffer, this.out, BLOCK);
      this.j = 0;
    }
    return this.blk[this.j++];
  }
  process(inputs, outputs) {
    const out = outputs[0][0];
    if (!this.ex || !out) return true;
    for (let i = 0; i < out.length; i++) {
      while (this.phase >= 1) { this.s0 = this.s1; this.s1 = this.next(); this.phase -= 1; }
      out[i] = this.s0 + (this.s1 - this.s0) * this.phase;
      this.phase += this.step;
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}

class Rec extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0];
    if (ch && ch.length) {
      const x = new Float32Array(ch[0].length);
      for (const c of ch) for (let i = 0; i < x.length; i++) x[i] += c[i] / ch.length;
      this.port.postMessage(x, [x.buffer]);
    }
    return true;
  }
}

registerProcessor("reels-preview", Preview);
registerProcessor("reels-rec", Rec);
