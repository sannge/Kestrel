// The Anthropic API brain: a key from the user's keychain, streaming, adaptive thinking, Kestrel's tools.
import Anthropic from '@anthropic-ai/sdk';
import { MAX_STEPS, type Session } from '../core/session.ts';
import { jsonSchema } from '../tools/index.ts';
import { systemPrompt, type Brain } from './brain.ts';

type Client = Pick<Anthropic, 'beta'>;
type Msg = Anthropic.Beta.BetaMessageParam;
/** Models that fold long chats server-side: older turns become a summary instead of hitting the context limit. */
const COMPACTS = /^claude-(opus-5|opus-4-[678]|sonnet-4-6|fable|mythos)/;

export class ApiBrain implements Brain {
  readonly id = 'api'; readonly label: string;
  readonly #client: Client; readonly #model: string;
  #messages: Msg[] = [];
  constructor({ apiKey, model = 'claude-opus-5-5', client }: { apiKey?: string; model?: string; client?: Client }) {
    this.#client = client ?? new Anthropic({ apiKey }); this.#model = model; this.label = `Claude API (${model})`;
  }
  reset() { this.#messages = []; }
  /** Pictures aren't kept across a restart: they'd make the saved chat huge, and the brain has already seen them. */
  save() {
    const drop = (b: Anthropic.Beta.BetaContentBlockParam) => (b.type === 'tool_result' && Array.isArray(b.content) ? { ...b, content: b.content.map((c) => (c.type === 'image' ? { type: 'text' as const, text: '[a picture, not kept after a restart]' } : c)) } : b);
    return this.#messages.map((m) => (Array.isArray(m.content) ? { ...m, content: m.content.map(drop) } : m));
  }
  restore(m: unknown) { if (Array.isArray(m)) this.#messages = m as Msg[]; }

  async turn(text: string, s: Session, signal: AbortSignal): Promise<void> {
    const tools = [...s.tools.values()].map((t) => ({ name: t.name, description: t.description, input_schema: jsonSchema(t) as Anthropic.Beta.BetaTool.InputSchema, eager_input_streaming: true }));
    const messages = this.#messages; // a New chat during this turn swaps the array, so late writes land in the old one
    messages.push({ role: 'user', content: text });
    for (let step = 0; step <= MAX_STEPS; step++) {
      const fold = COMPACTS.test(this.#model) ? { betas: ['compact-2026-01-12'], context_management: { edits: [{ type: 'compact_20260112' as const }] } } : {};
      const stream = this.#client.beta.messages.stream({ model: this.#model, max_tokens: 32_000, thinking: { type: 'adaptive' }, system: systemPrompt(s), tools, messages, ...fold }, { signal });
      stream.on('text', (t) => s.send({ type: 'text', text: t }));
      const msg = await stream.finalMessage();
      messages.push({ role: 'assistant', content: msg.content as Anthropic.Beta.BetaContentBlockParam[] }); // whole, so a compaction block is kept
      if (msg.stop_reason === 'refusal') return s.send({ type: 'status', text: 'Claude declined to continue with this.' });
      const uses = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
      if (!uses.length) return;
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      try {
        for (const u of uses) {
          // A reply cut off by the length limit can carry a half-written tool input: never run it.
          const r = msg.stop_reason === 'max_tokens' ? { ok: false, text: 'Your reply was cut off before this input was complete. Send it again, smaller.' } : await s.call(u.name, u.input, signal);
          results.push({ type: 'tool_result', tool_use_id: u.id, is_error: !r.ok, content: r.pictures?.length ? [{ type: 'text', text: r.text }, ...r.pictures.map((p) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: p.mime, data: p.data } }))] : r.text });
        }
      } finally { // a call that threw (the audit log can't be written) still answers every request, or the API refuses the chat
        for (const u of uses.slice(results.length)) results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'This step did not finish.' });
        messages.push({ role: 'user', content: results });
      }
      if (signal.aborted) return;
    }
  }
}
