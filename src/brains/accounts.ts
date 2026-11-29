// Signing in to the Claude and ChatGPT subscriptions from the app, with each provider's own sign-in flow:
// the official CLI opens the provider's page in the browser and keeps the login in its own store, so Kestrel
// never sees a password or token. Kestrel only starts the flow, reports progress and asks for status.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import nodePath from 'node:path';
import { createRequire } from 'node:module';
import { subscriptionEnv } from './claude.ts';

export type AccountId = 'claude' | 'chatgpt';
export interface Cmd { file: string; pre: string[] }
export interface LoginEvent { id: AccountId; state: 'started' | 'open' | 'code' | 'done' | 'failed'; text?: string; url?: string }

const require = createRequire(import.meta.url);
const pkgDir = (name: string): string | undefined => { try { return nodePath.dirname(require.resolve(`${name}/package.json`)); } catch { return undefined; } };

/** The Claude binary bundled with the Agent SDK for this OS, else `claude` on PATH. */
export function claudeCmd(): Cmd {
  const dir = pkgDir(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`), exe = dir && nodePath.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
  return { file: exe && fs.existsSync(exe) ? exe : 'claude', pre: [] };
}
/** Codex bundled with Kestrel when present (run by this Node, no shell), else `codex` on PATH. */
export function codexCmd(): Cmd {
  const dir = process.env.KESTREL_CODEX ? undefined : pkgDir('@openai/codex');
  return dir ? { file: process.execPath, pre: [nodePath.join(dir, 'bin', 'codex.js')] } : { file: process.env.KESTREL_CODEX ?? 'codex', pre: [] };
}
const cmdFor = (id: AccountId) => (id === 'claude' ? claudeCmd() : codexCmd());
const envFor = (id: AccountId) => (id === 'claude' ? subscriptionEnv(process.env) : { ...process.env });
// Only `codex`/`claude` found on PATH can be a .cmd script on Windows, which needs a shell; the bundled ones never do.
export const needsShell = (c: Cmd) => process.platform === 'win32' && !nodePath.isAbsolute(c.file);
const run = (id: AccountId, args: string[]) => { const c = cmdFor(id); return spawn(c.file, [...c.pre, ...args], { env: envFor(id), shell: needsShell(c), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); };

function collect(child: ChildProcess, ms: number): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    const t = setTimeout(() => child.kill(), ms);
    child.stdout?.on('data', (b: Buffer) => (out += b)); child.stderr?.on('data', (b: Buffer) => (out += b));
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
    child.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
    child.stdin?.on('error', () => { /* it quit first (EPIPE): 'close' above reports it */ }).end();
  });
}

/** Whether the subscription is signed in. Never returns tokens: only yes/no and a short label. */
export async function accountStatus(id: AccountId): Promise<{ connected: boolean; detail: string }> {
  const { code, out } = await collect(run(id, id === 'claude' ? ['auth', 'status', '--json'] : ['login', 'status']), 20_000);
  if (code === -1) return { connected: false, detail: id === 'chatgpt' ? 'ChatGPT support is not installed' : 'Claude support is not installed' };
  if (id === 'claude') {
    try { const s = JSON.parse(out.slice(out.indexOf('{'))) as { loggedIn?: boolean; authMethod?: string }; return { connected: !!s.loggedIn, detail: s.loggedIn ? 'Signed in' : 'Not signed in' }; } catch { return { connected: false, detail: 'Not signed in' }; }
  }
  return { connected: code === 0, detail: code === 0 ? (/chatgpt/i.test(out) ? 'Signed in with ChatGPT' : 'Signed in') : 'Not signed in' };
}

/** Sign-in pages Kestrel will open in the browser for a login flow: the providers' own sites only. */
export const isProviderPage = (u: string): boolean => {
  try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)(claude\.ai|claude\.com|anthropic\.com|openai\.com|chatgpt\.com)$/.test(x.hostname); } catch { return false; }
};

export interface Login { code(text: string): void; cancel(): void }
/** Starts the provider's sign-in. The CLI opens the browser itself; the page link is also passed on in case it can't. */
export function startLogin(id: AccountId, on: (e: LoginEvent) => void): Login {
  const child = run(id, id === 'claude' ? ['auth', 'login', '--claudeai'] : ['login']);
  let seen = '', shown = '', asked = false, done = false;
  const finish = (e: LoginEvent) => { if (!done) { done = true; on(e); } };
  const read = (b: Buffer) => {
    seen = (seen + b.toString()).slice(-4000);
    const url = seen.match(/https:\/\/[^\s"'<>]+/g)?.find(isProviderPage);
    if (url && url !== shown) on({ id, state: 'open', url: (shown = url) });
    if (!asked && /paste|enter (the )?code|authorization code/i.test(seen)) { asked = true; on({ id, state: 'code' }); }
  };
  child.stdout.on('data', read); child.stderr.on('data', read);
  child.stdin.on('error', () => { /* a code typed after it quit (EPIPE): 'close' below reports how it ended */ });
  child.on('error', (e) => finish({ id, state: 'failed', text: e.message }));
  child.on('close', (code) => finish(code === 0 ? { id, state: 'done' } : { id, state: 'failed', text: seen.trim().split('\n').at(-1)?.slice(0, 200) || `exited with ${code}` }));
  on({ id, state: 'started' });
  const timer = setTimeout(() => child.kill(), 10 * 60_000);
  child.on('close', () => clearTimeout(timer));
  return { code: (text) => { child.stdin.write(`${text.trim()}\n`); }, cancel: () => child.kill() };
}

export async function logout(id: AccountId): Promise<void> { await collect(run(id, id === 'claude' ? ['auth', 'logout'] : ['logout']), 20_000); }
