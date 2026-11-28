// Microphone to 16-bit PCM, posted every ~100 ms. Runs in an AudioWorklet so the page never stutters.
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(1600); this.n = 0; }
  process([input]) {
    const ch = input?.[0];
    if (!ch) return true;
    let peak = 0;
    for (let i = 0; i < ch.length; i++) {
      const v = Math.max(-1, Math.min(1, ch[i]));
      peak = Math.max(peak, Math.abs(v));
      this.buf[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.n === this.buf.length) { this.port.postMessage({ pcm: this.buf.buffer.slice(0), peak }); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
