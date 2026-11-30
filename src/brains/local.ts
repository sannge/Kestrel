// A model on this computer, through Ollama, LM Studio, llama.cpp or any OpenAI-compatible server: nothing leaves
// the computer. It needs a model that can call tools; one that can see pictures gets the screen and images too.
// It never falls back to a cloud model on its own, since the point of choosing it is that nothing goes out.
// Gemini speaks the same format, so the Gemini brain is this class pointed at Google with the user's free key.
import { MAX_STEPS, type Session } from '../core/session.ts';
import { jsonSchema } from '../tools/index.ts';
import { systemPrompt, type Brain } from './brain.ts';

type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
type Call = { id: string; type: 'function'; function: { name: string; arguments: string } };
type Msg = { role: 'user' | 'assistant' | 'tool'; content: string | Part[] | null; tool_calls?: Call[]; tool_call_id?: string };
export interface LocalSettings { url: string; model: string }
export const LOCAL_DEFAULT: LocalSettings = { url: 'http://127.0.0.1:11434/v1', model: 'qwen3' };
export const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
type Opts = LocalSettings & { key?: string; fetcher?: typeof fetch; gemini?: boolean };

/** The lines of a server-sent event stream, as JSON. */
async function* events(body: AsyncIterable<Uint8Array>) {
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
      const line = buf.slice(0, i).trim();
      if (line === 'data: [DONE]') return;
      if (line.startsWith('data:')) try { yield JSON.parse(line.slice(5)); } catch { /* a keep-alive or a partial line */ }
    }
  }
}

export class LocalBrain implements Brain {
  readonly id: 'local' | 'gemini'; readonly label: string;
  readonly #o: Opts; readonly #who: string;
  #messages: Msg[] = [];
  constructor(o: Opts) {
    this.#o = o; this.id = o.gemini ? 'gemini' : 'local';
    this.label = o.gemini ? `Gemini (${o.model})` : `On this computer (${o.model})`; this.#who = o.gemini ? 'Gemini' : 'The model on this computer';
  }
  reset() { this.#messages = []; }
  save() { return this.#messages.map((m) => (Array.isArray(m.content) ? { ...m, content: m.content.map((p) => (p.type === 'image_url' ? { type: 'text' as const, text: '[a picture, not kept after a restart]' } : p)) } : m)); }
  restore(m: unknown) { if (Array.isArray(m)) this.#messages = m as Msg[]; }

  async turn(text: string, s: Session, signal: AbortSignal): Promise<void> {
    const { url, model, key, fetcher = fetch } = this.#o, messages = this.#messages;
    if (this.#o.gemini && !key) throw new Error('Save a Gemini key in Settings first. It is free from Google AI Studio.');
    const tools = [...s.tools.values()].map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: jsonSchema(t) } }));
    messages.push({ role: 'user', content: text });
    for (let step = 0; step <= MAX_STEPS; step++) {
      const res = await fetcher(`${url.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', signal, headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model, stream: true, tools, messages: [{ role: 'system', content: systemPrompt(s) }, ...messages] }),
      }).catch((e: Error) => { if (signal.aborted) throw e; throw new Error(`${this.#who} didn't answer at ${url} (${e.message}).${this.#o.gemini ? '' : ' Is Ollama or LM Studio running?'}`); });
      if (!res.ok || !res.body) throw new Error(`${this.#who} said ${res.status}: ${(await res.text()).slice(0, 300)}`);
      let content = ''; const calls: Call[] = [];
      for await (const d of events(res.body as unknown as AsyncIterable<Uint8Array>)) {
        const delta = d?.choices?.[0]?.delta ?? {};
        if (typeof delta.content === 'string' && delta.content) { content += delta.content; s.send({ type: 'text', text: delta.content }); }
        for (const c of delta.tool_calls ?? []) {
          const k = (calls[c.index ?? calls.length] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
          k.id ||= c.id ?? `call_${step}_${c.index ?? 0}`; k.function.name += c.function?.name ?? ''; k.function.arguments += c.function?.arguments ?? '';
        }
      }
      const used = calls.filter(Boolean);
      messages.push({ role: 'assistant', content: content || null, ...(used.length ? { tool_calls: used } : {}) });
      if (!used.length) return;
      const pictures: Part[] = []; let done = 0;
      try {
        for (const c of used) {
          let args: unknown = null; try { args = JSON.parse(c.function.arguments || '{}'); } catch { /* answered below */ }
          const r = args === null ? { ok: false, text: 'Those arguments weren\'t valid JSON. Send them again.' } : await s.call(c.function.name, args, signal);
          messages.push({ role: 'tool', tool_call_id: c.id, content: r.text }); done++;
          for (const p of 'pictures' in r ? r.pictures ?? [] : []) pictures.push({ type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}` } });
        }
      } finally { // a call that threw still answers every request, or the server refuses the chat from then on
        for (const c of used.slice(done)) messages.push({ role: 'tool', tool_call_id: c.id, content: 'This step did not finish.' });
      }
      // Tool messages carry only text in this format, so pictures follow as the user's next message.
      if (pictures.length) messages.push({ role: 'user', content: [{ type: 'text', text: 'The pictures from those steps:' }, ...pictures] });
      if (signal.aborted) return;
    }
  }
}
