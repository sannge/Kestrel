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
  return () => forgetInstance(dir, inst);
}
/** Removes the instance file only while it still names this launch (its key is new each time), never a newer one. */
const forgetInstance = (dir: string, inst: Instance) => { try { if ((JSON.parse(fs.readFileSync(fileIn(dir), 'utf8')) as Instance).key === inst.key) fs.rmSync(fileIn(dir)); } catch { /* already gone */ } };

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

/** Asks a running Kestrel to open its window; with show false, only whether one answers (a start at login when one already is).
 *  The pid alone can't tell: after a crash another program may have that pid. A file nothing listens behind is left from a
 *  crash, so it goes, and the old lock it named is then stale too. */
export async function showRunning(dir: string, show = true): Promise<boolean> {
  let inst: Instance; try { inst = JSON.parse(fs.readFileSync(fileIn(dir), 'utf8')) as Instance; } catch { return false; }
  try {
    const r = await fetch(`http://127.0.0.1:${inst.port}/api/show`, { method: 'POST', headers: { 'x-kestrel-launch': inst.key, ...(show ? {} : { 'x-kestrel-ping': '1' }) }, signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch (e) {
    if ((e as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED') forgetInstance(dir, inst); // unless a newer launch has written its own meanwhile
    return false;
  }
}
export const isRunning = (dir: string) => showRunning(dir, false);

/** Starts Kestrel in the background with no console window, logging to kestrel.log, and returns at once.
 *  It runs from the home folder, so neither it nor the browser it opens holds the app folder open during an update. */
export function startDetached(dir: string, entry: string, args: string[] = []): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const log = fs.openSync(nodePath.join(dir, 'kestrel.log'), 'a');
  spawn(process.execPath, [...process.execArgv, entry, ...args], { cwd: os.homedir(), detached: true, windowsHide: true, stdio: ['ignore', log, log] }).unref();
}
