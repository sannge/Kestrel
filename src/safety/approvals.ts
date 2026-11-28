// One-shot approvals bound to the exact step: a yes covers this tool with these arguments, once, for five minutes.
import { createHash, randomUUID } from 'node:crypto';

export interface ApprovalRequest { id: string; key: string; tool: string; args: unknown; reason: string }

/** JSON with sorted keys, so the same arguments always give the same key. */
export const canonical = (v: unknown): string =>
  v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`) : JSON.stringify(v ?? null);
export const approvalKey = (tool: string, args: unknown): string => createHash('sha256').update(`${tool}\n${canonical(args)}`).digest('hex');

export class Approvals {
  readonly #pending = new Map<string, { key: string; done: (yes: boolean) => void }>();
  readonly #onAsk: (r: ApprovalRequest) => void;
  readonly #timeoutMs: number;
  constructor(onAsk: (r: ApprovalRequest) => void, timeoutMs = 5 * 60_000) { this.#onAsk = onAsk; this.#timeoutMs = timeoutMs; }

  /** Resolves true only on an explicit yes for exactly this step; no answer in time is a no. */
  ask(tool: string, args: unknown, reason: string): Promise<boolean> {
    const id = randomUUID(), key = approvalKey(tool, args);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.#settle(id, false), this.#timeoutMs);
      timer.unref?.();
      this.#pending.set(id, { key, done: (yes) => { clearTimeout(timer); resolve(yes); } });
      this.#onAsk({ id, key, tool, args, reason });
    });
  }
  /** The answer must name the request and the step it was shown; anything else is ignored. */
  answer(id: string, key: string, yes: boolean): boolean {
    const p = this.#pending.get(id);
    if (!p || p.key !== key) return false;
    this.#settle(id, yes);
    return true;
  }
  cancelAll(): void { for (const id of [...this.#pending.keys()]) this.#settle(id, false); }
  get waiting(): number { return this.#pending.size; }
  #settle(id: string, yes: boolean): void { const p = this.#pending.get(id); if (!p) return; this.#pending.delete(id); p.done(yes); }
}
