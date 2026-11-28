// One-shot approvals bound to the exact step: a yes covers this tool with these arguments, once, for five minutes.
import { createHash, randomUUID } from 'node:crypto';

export interface ApprovalRequest { id: string; key: string; tool: string; args: unknown; reason: string }

/** JSON with sorted keys, so the same arguments always give the same key. */
export const canonical = (v: unknown): string =>
  v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`) : JSON.stringify(v ?? null);
export const approvalKey = (tool: string, args: unknown): string => createHash('sha256').update(`${tool}\n${canonical(args)}`).digest('hex');

export class Approvals {
  readonly #pending = new Map<string, { request: ApprovalRequest; done: (yes: boolean) => void }>();
  readonly #onAsk: (r: ApprovalRequest) => void;
  readonly #timeoutMs: number;
  constructor(onAsk: (r: ApprovalRequest) => void, timeoutMs = 5 * 60_000) { this.#onAsk = onAsk; this.#timeoutMs = timeoutMs; }

  /** Resolves true only on an explicit yes for exactly this step; no answer in time, or Stop, is a no. */
  ask(tool: string, args: unknown, reason: string, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    const request = { id: randomUUID(), key: approvalKey(tool, args), tool, args, reason }, stop = () => this.#settle(request.id, false);
    return new Promise((resolve) => {
      const timer = setTimeout(stop, this.#timeoutMs);
      signal?.addEventListener('abort', stop, { once: true });
      this.#pending.set(request.id, { request, done: (yes) => { clearTimeout(timer); signal?.removeEventListener('abort', stop); resolve(yes); } });
      this.#onAsk(request);
    });
  }
  /** The answer must name the request and the step it was shown; anything else is ignored. */
  answer(id: string, key: string, yes: boolean): boolean {
    const p = this.#pending.get(id);
    if (!p || p.request.key !== key) return false;
    this.#settle(id, yes);
    return true;
  }
  cancelAll(): void { for (const id of [...this.#pending.keys()]) this.#settle(id, false); }
  get waiting(): number { return this.#pending.size; }
  /** What still waits for an answer, so a reloaded window can show it again. */
  get pending(): ApprovalRequest[] { return [...this.#pending.values()].map((p) => p.request); }
  #settle(id: string, yes: boolean): void { const p = this.#pending.get(id); if (!p) return; this.#pending.delete(id); p.done(yes); }
}
