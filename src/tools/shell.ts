// run_command: classified before it runs, run without the user's API keys in its environment, cut off on time.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { z } from 'zod';
import { classifyCommand } from '../safety/index.ts';
import { clip, defineTool, type ToolCtx } from './tool.ts';

const TIMEOUT_MS = 120_000;
const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|SESSION)/i;
/** The child gets the user's environment minus anything that looks like a credential, so `echo $API_KEY` finds nothing. */
export const cleanEnv = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env).filter(([k]) => !SECRET_ENV.test(k)));
/** Commands still running, so none outlives Kestrel: in its own process group, a command no longer dies with Kestrel's terminal. */
const live = new Map<number, boolean>();
process.on('exit', () => { for (const [pid, win] of live) killTree(pid, win, true); });
const opts = (ctx: ToolCtx) => ({ exists: fs.existsSync, cwd: ctx.cwd, own: ctx.own, readOnly: ctx.readOnly, win: ctx.win });

export const runCommand = defineTool({
  name: 'run_command', effect: 'exec',
  description: 'Run one shell command (sh on macOS/Linux, cmd on Windows) and get its output. Risky commands ask the user; dangerous ones are refused.',
  schema: z.object({ command: z.string().min(1).max(4000) }),
  check: ({ command }, ctx) => classifyCommand(command, ctx.home, opts(ctx)),
  run: ({ command }, ctx) => new Promise((resolve) => {
    const [file, args] = ctx.win ? [process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', command]] : ['/bin/sh', ['-c', command]];
    // Its own process group (POSIX) so a timeout or Cancel stops everything it started, not just the shell.
    const child = spawn(file!, args as string[], { cwd: ctx.cwd, env: { ...cleanEnv(process.env), NoDefaultCurrentDirectoryInExePath: '1' }, detached: !ctx.win, windowsHide: true, windowsVerbatimArguments: ctx.win, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', why = '';
    if (child.pid) live.set(child.pid, ctx.win);
    const add = (b: Buffer) => { if (out.length < 200_000) out += b.toString('utf8'); };
    const stop = (reason: string) => { if (!why && child.exitCode === null) { why = reason; killTree(child.pid, ctx.win); } };
    const timer = setTimeout(() => stop(`timed out after ${TIMEOUT_MS / 1000}s`), TIMEOUT_MS), cancel = () => stop('cancelled');
    if (ctx.signal?.aborted) cancel(); else ctx.signal?.addEventListener('abort', cancel, { once: true });
    const done = () => { clearTimeout(timer); ctx.signal?.removeEventListener('abort', cancel); if (child.pid) live.delete(child.pid); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    child.on('error', (e) => { done(); resolve(`Could not run it: ${e.message}`); });
    // Something left running in the background can hold the output open; stop reading a second after the shell exits.
    // On Windows a pid is free again as soon as its process ends, so the exit hook must not hold on to it.
    child.on('exit', () => { if (ctx.win && child.pid) live.delete(child.pid); setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 1000).unref(); });
    child.on('close', (code, sig) => {
      done(); ctx.taint.markPrivate('command output');
      resolve(`${clip(out.trim()) || '(no output)'}\n[exit ${why || (sig ? `killed by ${sig}` : code)}]`);
    });
  }),
});

/** Stops a process and everything it started: its group on macOS/Linux, its tree on Windows. `sync` while Kestrel exits:
 *  Windows ends a child that isn't detached (taskkill too) with its parent, so taskkill must finish first. */
function killTree(pid: number | undefined, win: boolean, sync = false) {
  if (!pid) return;
  const args = ['/T', '/F', '/PID', String(pid)], o = { windowsHide: true, stdio: 'ignore' } as const;
  try { if (!win) process.kill(-pid, 'SIGKILL'); else if (sync) spawnSync('taskkill', args, { ...o, timeout: 5000 }); else spawn('taskkill', args, o).on('error', () => {}); } catch { /* already gone */ }
}
