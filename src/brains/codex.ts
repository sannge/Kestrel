// The ChatGPT subscription brain: OpenAI's Codex CLI, signed in from Kestrel's Settings (or `codex login`).
// Its own shell, patch, browser and web tools are switched off and it runs in a read-only sandbox, so it can only
// act through Kestrel's MCP tools. If it ever starts one of its own tools anyway, the run is stopped.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import readline from 'node:readline';
import type { Session } from '../core/session.ts';
import { systemPrompt, type Brain } from './brain.ts';
import type { McpBridge } from './mcp.ts';
import { codexCmd, needsShell } from './accounts.ts';

const OFF = ['shell_tool', 'unified_exec', 'apply_patch_freeform', 'js_repl', 'view_image', 'image_generation', 'multi_agent', 'plugins', 'apps', 'memory_tool', 'browser_use', 'computer_use', 'hooks', 'codex_hooks'];
const FOREIGN = new Set(['command_execution', 'file_change', 'web_search']);

/** MCP servers the user set up for Codex elsewhere: turned off for Kestrel's runs so only Kestrel's tools exist. */
export function otherMcpServers(home = os.homedir(), env = process.env): string[] {
  const file = nodePath.join(env.CODEX_HOME ?? nodePath.join(home, '.codex'), 'config.toml');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  return [...new Set([...text.matchAll(/^\s*\[mcp_servers\.([A-Za-z0-9_-]+)\]/gm)].map((m) => m[1]!))].filter((n) => n !== 'kestrel');
}

/** Every value is a bare TOML word or URL (no quotes, no spaces), so it passes safely through cmd.exe on Windows too. */
export function codexArgs(url: string, resume?: string, others: string[] = []): string[] {
  const c = [...OFF.map((f) => `features.${f}=false`), 'web_search=disabled', 'approval_policy=never',
    `mcp_servers.kestrel.url=${url}`, 'mcp_servers.kestrel.bearer_token_env_var=KESTREL_MCP_TOKEN', 'mcp_servers.kestrel.default_tools_approval_mode=auto',
    'mcp_servers.kestrel.required=true', 'mcp_servers.kestrel.tool_timeout_sec=600', ...others.map((n) => `mcp_servers.${n}.enabled=false`)];
  return ['exec', '--experimental-json', '--skip-git-repo-check', '--sandbox', 'read-only', ...c.flatMap((x) => ['-c', x]), ...(resume ? ['resume', resume] : [])];
}

export class CodexBrain implements Brain {
  readonly id = 'chatgpt'; readonly label = 'ChatGPT (your subscription)';
  readonly #bridge: McpBridge; readonly #url: () => string;
  #thread?: string;
  constructor({ bridge, url }: { bridge: McpBridge; url: () => string }) { this.#bridge = bridge; this.#url = url; }
  reset() { this.#thread = undefined; }
  save() { return this.#thread; }
  restore(id: unknown) { if (typeof id === 'string' && /^[\w-]{1,100}$/.test(id)) this.#thread = id; }

  turn(text: string, s: Session, signal: AbortSignal): Promise<void> {
    const prompt = this.#thread ? text : `${systemPrompt(s)}\n\n---\n\n${text}`;
    return this.#bridge.during(s, signal, () => new Promise<void>((resolve, reject) => {
      const c = codexCmd();
      const child = spawn(c.file, [...c.pre, ...codexArgs(this.#url(), this.#thread, otherMcpServers())], { cwd: s.home, signal, shell: needsShell(c), windowsHide: true, env: { ...process.env, KESTREL_MCP_TOKEN: this.#bridge.token }, stdio: ['pipe', 'pipe', 'pipe'] });
      let err = '';
      child.stderr.on('data', (b: Buffer) => { err = (err + b.toString()).slice(-2000); });
      child.on('error', (e) => reject(new Error(/ENOENT/.test(e.message) ? 'ChatGPT support is not installed yet. Open Settings to set it up.' : e.message)));
      readline.createInterface({ input: child.stdout }).on('line', (line) => {
        let e: any; try { e = JSON.parse(line); } catch { return; }
        if (e.type === 'thread.started' && !signal.aborted) this.#thread = e.thread_id;
        else if (e.type?.startsWith('item.') && FOREIGN.has(e.item?.type)) { child.kill(); s.send({ type: 'status', text: `ChatGPT tried to use its own ${e.item.type.replace('_', ' ')} tool, so I stopped it.` }); }
        else if (e.type === 'item.completed' && e.item?.type === 'agent_message') s.send({ type: 'text', text: `${e.item.text}\n` });
        else if (e.type === 'turn.failed' || e.type === 'error') s.send({ type: 'status', text: `ChatGPT stopped: ${e.error?.message ?? e.message}` });
      });
      child.on('close', (code) => (code === 0 || signal.aborted || child.killed ? resolve() : reject(new Error(`Codex exited with ${code}. ${/login|auth/i.test(err) ? 'Sign in to ChatGPT in Settings.' : err.trim().split('\n').at(-1) ?? ''}`))));
      child.stdin.on('error', () => { /* Codex quit before reading it all (EPIPE): 'close' above settles the turn */ });
      child.stdin.end(prompt);
    }));
  }
}
