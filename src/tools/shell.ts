// run_command: classified before it runs, run without the user's API keys in its environment, cut off on time.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { z } from 'zod';
import { classifyCommand } from '../safety/index.ts';
import { clip, defineTool, type ToolCtx } from './tool.ts';

const TIMEOUT_MS = 120_000;
const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|SESSION)/i;
/** The child gets the user's environment minus anything that looks like a credential, so `echo $API_KEY` finds nothing. */
export const cleanEnv = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env).filter(([k]) => !SECRET_ENV.test(k)));
const opts = (ctx: ToolCtx) => ({ exists: fs.existsSync, cwd: ctx.cwd, own: ctx.own, readOnly: ctx.readOnly, win: ctx.win });

export const runCommand = defineTool({
  name: 'run_command', effect: 'exec',
  description: 'Run one shell command (sh on macOS/Linux, cmd on Windows) and get its output. Risky commands ask the user; dangerous ones are refused.',
  schema: z.object({ command: z.string().min(1).max(4000) }),
  check: ({ command }, ctx) => classifyCommand(command, ctx.home, opts(ctx)),
  run: ({ command }, ctx) => new Promise((resolve) => {
    const [file, args] = ctx.win ? [process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', command]] : ['/bin/sh', ['-c', command]];
    const child = spawn(file!, args as string[], { cwd: ctx.cwd, env: { ...cleanEnv(process.env), NoDefaultCurrentDirectoryInExePath: '1' }, signal: ctx.signal, timeout: TIMEOUT_MS, windowsVerbatimArguments: ctx.win, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const add = (b: Buffer) => { if (out.length < 200_000) out += b.toString('utf8'); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    child.on('error', (e) => resolve(`Could not run it: ${e.message}`));
    child.on('close', (code, sig) => {
      ctx.taint.markPrivate('command output');
      resolve(`${clip(out.trim()) || '(no output)'}\n[exit ${sig ? `killed by ${sig}` : code}]`);
    });
  }),
});
