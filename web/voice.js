// Gemini Live voice mode: mic -> Gemini (16 kHz PCM), Gemini's voice -> speakers (24 kHz), and tool calls
// sent back through Kestrel's own door (/api/live/tool), so voice gets exactly the same checks as typing.
const b64 = (buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export class Voice {
  constructor({ api, onState, onLevel, onHeard, onSaid, onTurnEnd }) { Object.assign(this, { api, onState, onLevel, onHeard, onSaid, onTurnEnd }); this.ws = null; }
  get on() { return !!this.ws || this.starting; }

  /** A stop() while this is still connecting cancels it: each await checks, and a mic it already got is let go. */
  async start() {
    if (this.on) return;
    this.starting = true; this.cancelled = false;
    try { await this.#start(); } finally { this.starting = false; }
  }
  async #start() {
    this.onState('connecting'); this.handle = null;
    const live = await this.api('/api/live/start', {});
    if (this.cancelled) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    if (this.cancelled) return stream.getTracks().forEach((t) => t.stop());
    this.stream = stream;
    this.inCtx = new AudioContext({ sampleRate: 16000 });
    this.outCtx = new AudioContext({ sampleRate: 24000 });
    await this.inCtx.audioWorklet.addModule('/mic.js');
    if (this.cancelled) return;
    const mic = new AudioWorkletNode(this.inCtx, 'mic');
    this.inCtx.createMediaStreamSource(this.stream).connect(mic);
    this.playing = new Set(); this.next = 0;
    mic.port.onmessage = ({ data }) => {
      this.onLevel(data.peak);
      if (this.ready && this.ws?.readyState === 1) this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64(data.pcm), mimeType: 'audio/pcm;rate=16000' } } }));
    };
    this.#connect(live);
  }
  #connect({ url, setup }) {
    const ws = (this.ws = new WebSocket(url));
    ws.onopen = () => ws.send(JSON.stringify({ setup }));
    ws.onclose = (e) => { // while a new connection is being made, the old one closing is expected
      if (this.ws !== ws || this.resuming || (e.code !== 1000 && this.#resume())) return;
      this.stop(); if (e.code !== 1000) this.onState('error', e.reason || 'Voice connection closed.');
    };
    ws.onmessage = async (e) => { const m = JSON.parse(typeof e.data === 'string' ? e.data : await e.data.text()); if (this.ws === ws) this.#message(m); };
  }
  /** Google ends a Live connection after a while: carry on in a new one from the last saved point, so a long talk keeps going. */
  #resume() {
    if (!this.handle || this.resuming) return false;
    this.resuming = true; this.ready = false; this.onState('connecting');
    const old = this.ws;
    this.api('/api/live/start', { handle: this.handle })
      .then((live) => { if (this.ws === old) { old.onclose = null; old.close(1000); this.#connect(live); } })
      .catch((e) => { if (this.ws === old) { this.stop(); this.onState('error', e.message); } })
      .finally(() => (this.resuming = false));
    return true;
  }

  async #message(m) {
    if (m.setupComplete) { this.ready = true; this.onState('listening'); }
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.handle = m.sessionResumptionUpdate.newHandle;
    if (m.goAway) this.#resume();
    const c = m.serverContent;
    if (c?.interrupted) this.#hush();
    for (const p of c?.modelTurn?.parts ?? []) if (p.inlineData?.data) this.#play(unb64(p.inlineData.data));
    if (c?.inputTranscription?.text) this.onHeard(c.inputTranscription.text);
    if (c?.outputTranscription?.text) this.onSaid(c.outputTranscription.text);
    if (c?.turnComplete) { this.turns = (this.turns ?? 0) + 1; this.onTurnEnd(); }
    if (m.toolCall) {
      this.onState('working');
      const ws = this.ws, functionResponses = [];
      for (const f of m.toolCall.functionCalls ?? []) {
        const r = await this.api('/api/live/tool', { name: f.name, args: f.args ?? {}, turn: this.turns ?? 0 }).catch((e) => ({ ok: false, text: e.message }));
        functionResponses.push({ id: f.id, name: f.name, response: r.ok ? { output: r.text } : { error: r.text } });
      }
      if (this.ws !== ws) return; // stopped (or moved to a new connection) while the tools ran
      ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
      this.onState('listening');
    }
  }
  #play(bytes) {
    const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1), buf = this.outCtx.createBuffer(1, pcm.length, 24000), ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const src = this.outCtx.createBufferSource();
    src.buffer = buf; src.connect(this.outCtx.destination);
    this.next = Math.max(this.next, this.outCtx.currentTime);
    src.start(this.next); this.next += buf.duration;
    this.playing.add(src); src.onended = () => this.playing.delete(src);
  }
  #hush() { for (const s of this.playing ?? []) s.stop(); this.playing?.clear(); this.next = 0; }

  stop() {
    const ws = this.ws; this.ws = null; this.ready = false; this.cancelled = true;
    ws?.close(1000);
    this.#hush();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.inCtx?.close().catch(() => {}); this.outCtx?.close().catch(() => {}); // closing a closed one rejects
    this.stream = this.inCtx = this.outCtx = null;
    this.onLevel(0); this.onState('off');
  }
}
