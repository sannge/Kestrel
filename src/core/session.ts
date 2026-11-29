// One conversation's state, and the single door every tool call goes through, whichever brain asked for it:
// validate -> check (policy, then the permission mode) -> ask if needed -> run with a timeout -> audit.
import { EventEmitter } from 'node:events';
import { Approvals, approvalKey, decide, Taint, type ApprovalRequest, type Level, type Mode } from '../safety/index.ts';
import { TOOLS, type Tool, type ToolCtx } from '../tools/index.ts';
import type { Memory } from '../memory/store.ts';
import type { Audit } from '../audit/log.ts';
import type { Jobs } from './jobs.ts';
import type { Picture } from '../tools/tool.ts';
import type { Helper } from '../screen/helper.ts';

export type KEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; name: string; args: unknown; level: Level; reason: string }
  | { type: 'tool-result'; id: string; ok: boolean; text: string }
  | { type: 'approval'; request: ApprovalRequest }
  | { type: 'taint'; private: string[]; untrusted: string[] }
  | { type: 'status'; text: string };

export interface SessionOpts {
  home: string; cwd?: string; win?: boolean; readOnly?: string[]; own?: string | null;
  memory: Memory; audit: Audit; jobs?: Jobs; screen?: Helper; tools?: Tool[]; approvalTimeoutMs?: number; stepTimeoutMs?: number;
  /** The permission mode, read at every step so a change in Settings counts at once. Without one: Ask every time. */
  mode?: () => Mode; backups?: string;
}
export interface CallResult { ok: boolean; text: string; pictures?: Picture[] }
export const MAX_STEPS = 25, MAX_REPEATS = 2;
const aborted = (s: AbortSignal) => new Promise<never>((_, reject) => (s.aborted ? reject(s.reason) : s.addEventListener('abort', () => reject(s.reason), { once: true })));

export class Session extends EventEmitter<{ event: [KEvent] }> {
  readonly taint = new Taint();
  readonly approvals: Approvals;
  readonly tools: Map<string, Tool>;
  readonly #o: SessionOpts;
  /** A scheduled run: nobody is there to say yes, so a step that asks is refused instead. */
  unattended = false;
  #steps = 0; #seen = new Map<string, number>(); #ids = 0;

  constructor(o: SessionOpts) {
    super();
    this.#o = o;
    this.tools = new Map((o.tools ?? TOOLS).map((t) => [t.name, t]));
    this.approvals = new Approvals((request) => this.emit('event', { type: 'approval', request }), o.approvalTimeoutMs);
  }
  get home() { return this.#o.home; }
  get notes() { return this.#o.memory.notes; }
  set memory(m: Memory) { this.#o.memory = m; }
  send(e: KEvent) { this.emit('event', e); }
  /** A new user message: the step budget and the repeat guard start again; taint does not. */
  newTurn() { this.#steps = 0; this.#seen.clear(); }

  async call(name: string, raw: unknown, signal: AbortSignal = new AbortController().signal): Promise<CallResult> {
    const id = `t${++this.#ids}`, tool = this.tools.get(name);
    if (!tool) return this.#end(id, name, raw, false, `There is no tool called ${name}.`);
    const parsed = tool.schema.safeParse(raw ?? {});
    if (!parsed.success) return this.#end(id, name, raw, false, `Those arguments don't fit ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'} ${i.message}`).join('; ')}`);
    const args = parsed.data, key = approvalKey(name, args);
    if (signal.aborted) return this.#end(id, name, args, false, 'Stopped: the user pressed Stop.');
    if (++this.#steps > MAX_STEPS) return this.#end(id, name, args, false, `That's ${MAX_STEPS} steps for one message; stop and tell the user where things stand.`);
    const seen = (this.#seen.get(key) ?? 0) + 1;
    this.#seen.set(key, seen);
    if (seen > MAX_REPEATS) return this.#end(id, name, args, false, 'This exact step already ran twice in this turn; try something different or tell the user.');

    const ctx = this.#ctx(signal), before = JSON.stringify(this.taint.state);
    const mode = this.#o.mode?.() ?? 'ask', own = await tool.check(args, ctx), v = decide(mode, own, tool.effect, args, this.taint, this.unattended, tool.watched);
    this.send({ type: 'tool', id, name, args, level: v.level, reason: v.reason });
    this.#o.audit.write({ kind: 'check', tool: name, args, level: v.level, reason: v.reason, mode, tier: own.level });
    if (v.level === 'block') return this.#end(id, name, args, false, `Blocked: ${v.reason}`);
    if (v.level === 'ask' && this.unattended) return this.#end(id, name, args, false, `This needs the user's yes (${v.reason}), and this is a scheduled run with nobody there, so it did not run. Say what is ready and what waits for them.`);
    if (v.level === 'ask' && !(await this.approvals.ask(name, args, v.reason, signal))) return this.#end(id, name, args, false, signal.aborted ? 'Stopped: the user pressed Stop.' : 'The user said no (or did not answer), so this did not run.');
    if (signal.aborted) return this.#end(id, name, args, false, 'Stopped: the user pressed Stop.');

    const timer = AbortSignal.timeout(this.#o.stepTimeoutMs ?? 150_000), stop = AbortSignal.any([signal, timer]);
    try { // a tool that ignores the signal (say, a read stuck on a pipe) still ends the step on Stop or the timeout
      const out = await Promise.race([tool.run(args, { ...ctx, signal: stop }), aborted(stop)]), o = typeof out === 'string' ? { text: out } : out;
      return { ...this.#end(id, name, args, true, o.text), ...(o.pictures?.length ? { pictures: o.pictures } : {}) };
    } catch (e) {
      return this.#end(id, name, args, false, signal.aborted ? 'Stopped: the user pressed Stop.' : timer.aborted ? 'That step took too long and was stopped.' : `It failed: ${(e as Error).message}`);
    } finally {
      if (JSON.stringify(this.taint.state) !== before) this.send({ type: 'taint', ...this.taint.state });
    }
  }

  #ctx(signal: AbortSignal): ToolCtx {
    const o = this.#o;
    return { home: o.home, cwd: o.cwd ?? o.home, win: o.win ?? process.platform === 'win32', readOnly: o.readOnly ?? [], own: o.own ?? null, backups: o.backups, memory: o.memory, taint: this.taint, signal, jobs: o.jobs, screen: o.screen };
  }
  #end(id: string, tool: string, args: unknown, ok: boolean, text: string): CallResult {
    this.send({ type: 'tool-result', id, ok, text });
    this.#o.audit.write({ kind: 'result', tool, args, ok, note: text.slice(0, 200) });
    return { ok, text };
  }
}
