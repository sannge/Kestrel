// The Anthropic API brain: a key from the user's keychain, streaming, adaptive thinking, Kestrel's tools.
import Anthropic from '@anthropic-ai/sdk';
import { MAX_STEPS, type Session } from '../core/session.ts';
import { jsonSchema } from '../tools/index.ts';
import { systemPrompt, type Brain } from './brain.ts';

type Client = Pick<Anthropic, 'messages'>;
type Msg = Anthropic.MessageParam;

export class ApiBrain implements Brain {
  readonly id = 'api'; readonly label: string;
  readonly #client: Client; readonly #model: string;
  #messages: Msg[] = [];
  constructor({ apiKey, model = 'claude-opus-5-5', client }: { apiKey?: string; model?: string; client?: Client }) {
    this.#client = client ?? new Anthropic({ apiKey }); this.#model = model; this.label = `Claude API (${model})`;
  }
  reset() { this.#messages = []; }

  async turn(text: string, s: Session, signal: AbortSignal): Promise<void> {
    const tools = [...s.tools.values()].map((t) => ({ name: t.name, description: t.description, input_schema: jsonSchema(t) as Anthropic.Tool.InputSchema, eager_input_streaming: true }));
    const messages = this.#messages; // a New chat during this turn swaps the array, so late writes land in the old one
    messages.push({ role: 'user', content: text });
    for (let step = 0; step <= MAX_STEPS; step++) {
      const stream = this.#client.messages.stream({ model: this.#model, max_tokens: 32_000, thinking: { type: 'adaptive' }, system: systemPrompt(s.home), tools, messages }, { signal });
      stream.on('text', (t) => s.send({ type: 'text', text: t }));
      const msg = await stream.finalMessage();
      messages.push({ role: 'assistant', content: msg.content as Anthropic.ContentBlockParam[] });
      if (msg.stop_reason === 'refusal') return s.send({ type: 'status', text: 'Claude declined to continue with this.' });
      const uses = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
      if (!uses.length) return;
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const u of uses) {
        // A reply cut off by the length limit can carry a half-written tool input: never run it.
        const r = msg.stop_reason === 'max_tokens' ? { ok: false, text: 'Your reply was cut off before this input was complete. Send it again, smaller.' } : await s.call(u.name, u.input, signal);
        results.push({ type: 'tool_result', tool_use_id: u.id, content: r.text, is_error: !r.ok });
      }
      messages.push({ role: 'user', content: results });
      if (signal.aborted) return;
    }
  }
}
