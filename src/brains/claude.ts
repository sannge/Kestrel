// The Claude subscription brain: the Claude Agent SDK, signed in with the user's own `claude` login.
// Claude Code's built-in tools, settings, hooks and other MCP servers are all switched off: it can only use Kestrel's.
import { createSdkMcpServer, query, tool, type CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { MAX_STEPS, type Session } from '../core/session.ts';
import { mcpResult, systemPrompt, type Brain } from './brain.ts';

const PREFIX = 'mcp__kestrel__';
/** Anything that isn't one of Kestrel's own tools is denied, whatever Claude Code would otherwise allow. */
export const onlyKestrel: CanUseTool = async (name, input) =>
  name.startsWith(PREFIX) ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Only Kestrel tools are available here.' };
/** The subscription login, not an API key: drop keys so the CLI never bills an API account by surprise. */
export const subscriptionEnv = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env).filter(([k, v]) => v !== undefined && !/^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_USE_(BEDROCK|VERTEX))$/.test(k))) as Record<string, string>;

export class ClaudeBrain implements Brain {
  readonly id = 'claude'; readonly label = 'Claude (your subscription)';
  readonly #model?: string;
  #resume?: string;
  #chat = 0; // bumped by New chat, so a late start message from the old chat can't bring it back
  constructor({ model }: { model?: string } = {}) { this.#model = model; }
  reset() { this.#resume = undefined; this.#chat++; }
  save() { return this.#resume; }
  restore(id: unknown) { if (typeof id === 'string' && /^[\w-]{1,100}$/.test(id)) this.#resume = id; }

  async turn(text: string, s: Session, signal: AbortSignal): Promise<void> {
    const server = createSdkMcpServer({
      name: 'kestrel', version: '0.1.0',
      tools: [...s.tools.values()].map((t) => tool(t.name, t.description, t.schema.shape, async (args) => {
        const r = await s.call(t.name, args, signal);
        return mcpResult(r);
      })),
    });
    const abort = new AbortController(), chat = this.#chat;
    signal.addEventListener('abort', () => abort.abort(), { once: true });
    const run = query({
      prompt: text,
      options: {
        model: this.#model, resume: this.#resume, abortController: abort, cwd: s.home, env: subscriptionEnv(process.env),
        tools: [], mcpServers: { kestrel: server }, strictMcpConfig: true, settingSources: [], allowedTools: [...s.tools.keys()].map((n) => PREFIX + n),
        canUseTool: onlyKestrel, permissionMode: 'default', systemPrompt: systemPrompt(s), includePartialMessages: true, maxTurns: MAX_STEPS,
      },
    });
    for await (const m of run) {
      if (m.type === 'system' && m.subtype === 'init') { if (chat === this.#chat && !signal.aborted) this.#resume = m.session_id; }
      else if (m.type === 'stream_event' && m.event.type === 'content_block_delta' && m.event.delta.type === 'text_delta') s.send({ type: 'text', text: m.event.delta.text });
      else if (m.type === 'result' && m.subtype !== 'success') s.send({ type: 'status', text: `Claude stopped: ${m.subtype.replace(/_/g, ' ')}.` });
    }
  }
}
