// One Kestrel at a time. The running copy leaves {port, pid, key} in a file only this user can read; a second
// launch uses the key to ask it for a new window instead of starting a second server on another port.
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { spawn } from 'node:child_process';

export interface Instance { port: number; pid: number; key: string }
const fileIn = (dir: string) => nodePath.join(dir, 'instance.json');

export function writeInstance(dir: string, inst: Instance): () => void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(fileIn(dir), JSON.stringify(inst), { mode: 0o600 });
  return () => { try { if ((JSON.parse(fs.readFileSync(fileIn(dir), 'utf8')) as Instance).pid === inst.pid) fs.rmSync(fileIn(dir)); } catch { /* already gone */ } };
}

/** Asks a running Kestrel to open its window. False when none is running (or the file is stale). */
export async function showRunning(dir: string): Promise<boolean> {
  try {
    const { port, key } = JSON.parse(fs.readFileSync(fileIn(dir), 'utf8')) as Instance;
    const r = await fetch(`http://127.0.0.1:${port}/api/show`, { method: 'POST', headers: { 'x-kestrel-launch': key }, signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch { return false; }
}

/** Whether a Kestrel is running, without asking it for a window (a start at login when one already is). */
export function isRunning(dir: string): boolean { try { process.kill((JSON.parse(fs.readFileSync(fileIn(dir), 'utf8')) as Instance).pid, 0); return true; } catch { return false; } }

/** Starts Kestrel in the background with no console window, logging to kestrel.log, and returns at once.
 *  It runs from the home folder, so neither it nor the browser it opens holds the app folder open during an update. */
export function startDetached(dir: string, entry: string, args: string[] = []): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const log = fs.openSync(nodePath.join(dir, 'kestrel.log'), 'a');
  spawn(process.execPath, [...process.execArgv, entry, ...args], { cwd: os.homedir(), detached: true, windowsHide: true, stdio: ['ignore', log, log] }).unref();
}
