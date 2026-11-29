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

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
/** One writer per data folder: an exclusive lock, taken before the audit log or the server opens, and let go on exit.
 *  A lock is stale when its process is gone, or when it is a minute old and the instance file names another (a pid reused after a crash). */
export function takeLock(dir: string): (() => void) | null {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = nodePath.join(dir, 'kestrel.lock'), me = String(process.pid);
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(file, me, { flag: 'wx', mode: 0o600 }); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let held = '', age = 0; try { held = fs.readFileSync(file, 'utf8'); age = Date.now() - fs.statSync(file).mtimeMs; } catch { continue; }
      const pid = Number(held), named = (() => { try { return (JSON.parse(fs.readFileSync(fileIn(dir), 'utf8')) as Instance).pid === pid; } catch { return false; } })();
      if (age < 60_000 ? !pid || alive(pid) : pid && alive(pid) && named) return null; // just taken (pid not written yet), or live
      try { if (fs.readFileSync(file, 'utf8') === held) fs.rmSync(file); } catch { /* another launch cleared it */ }
      continue;
    }
    const release = () => { try { if (fs.readFileSync(file, 'utf8') === me) fs.rmSync(file); } catch { /* already gone */ } };
    process.once('exit', release);
    return release;
  }
  return null;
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
