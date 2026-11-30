// Append-only audit log: one JSON line per step, each line carrying the hash of the one before it.
// Editing, deleting or reordering any past line breaks the chain, and `verify` says exactly where.
import fs from 'node:fs';
import nodePath from 'node:path';
import { createHash } from 'node:crypto';
import { canonical } from '../safety/approvals.ts';

export interface Entry { at: string; kind: string; tool?: string; args?: unknown; level?: string; reason?: string; mode?: string; tier?: string; ok?: boolean; note?: string }
const GENESIS = '0'.repeat(64);
const SECRETISH = /key|token|secret|pass(word)?|auth|cookie|credential/i;
/** Keys and tokens inside a value (a curl header in a command, a pasted key in a message) never reach the log. */
const SECRET_VALUE = /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20,})|\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{16,}/gi;
const hash = (prev: string, body: string) => createHash('sha256').update(prev + '\n' + body).digest('hex');

/** Keeps the log useful without turning it into a copy of the user's files or keys. */
export function redact(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') { const s = v.replace(SECRET_VALUE, (m, _k, word) => (word ? `${word} [redacted]` : '[redacted]')); return s.length > 300 ? `${s.slice(0, 300)}… (${s.length} chars)` : s; }
  if (!v || typeof v !== 'object') return v;
  if (depth > 4) return '[nested]'; // deeper than this is neither read for keys nor kept
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => redact(x, depth + 1));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRETISH.test(k) ? '[redacted]' : redact(x, depth + 1)]));
}

export class Audit {
  readonly file: string;
  #prev: string;
  #verified?: Verified;
  constructor(file: string) {
    this.file = file;
    fs.mkdirSync(nodePath.dirname(file), { recursive: true });
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', last = text.trimEnd().split('\n').at(-1);
    if (text && !text.endsWith('\n')) fs.appendFileSync(file, '\n'); // a half-written line stays on its own
    // A damaged last line (say, a hard kill mid-write) must not stop Kestrel starting; verify() still points at it.
    try { this.#prev = last ? (JSON.parse(last) as { hash: string }).hash : GENESIS; } catch { this.#prev = hash(GENESIS, `damaged: ${last}`); }
  }
  write(e: Omit<Entry, 'at'>): void {
    const body = canonical({ ...redact(e) as object, at: new Date().toISOString() });
    const next = hash(this.#prev, body); // moved on only once the line is in the file, so a failed write can't break the chain
    fs.appendFileSync(this.file, `${JSON.stringify({ body, hash: next })}\n`, { mode: 0o600 });
    this.#prev = next;
    if (this.#verified?.ok) this.#verified = { ok: true, lines: this.#verified.lines + 1 }; // each line chains onto the last
  }
  /** verify() once, then kept up to date as this (the only) writer appends, so the window's state stays cheap. */
  get verified(): Verified { return (this.#verified ??= verify(this.file)); }
}

/** Walks the chain from the start: ok, or the first line that was changed, removed or added out of order. */
export interface Verified { ok: boolean; lines: number; brokenAt?: number }
export function verify(file: string): Verified {
  if (!fs.existsSync(file)) return { ok: true, lines: 0 };
  let prev = GENESIS, n = 0;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    n++;
    try { const r = JSON.parse(line) as { body: string; hash: string }; if (r.hash !== hash(prev, r.body)) return { ok: false, lines: n, brokenAt: n }; prev = r.hash; }
    catch { return { ok: false, lines: n, brokenAt: n }; }
  }
  return { ok: true, lines: n };
}
