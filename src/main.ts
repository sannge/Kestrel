// kestrel                  start and open the window (or bring up the one already running); quits when it closes
// kestrel launch           the same, in the background with no console: what the desktop shortcut runs
// kestrel launch --background   start with no window (open at login): it waits in the menu bar or notification area
// kestrel --no-open        start and print the link
// kestrel audit verify     check that the audit log has not been edited
// kestrel key anthropic|gemini   save an API key in the OS keychain (typed, not echoed)
import nodePath from 'node:path';
import { App } from './core/app.ts';
import { startServer } from './server/http.ts';
import { openWindow } from './server/window.ts';
import { verify } from './audit/log.ts';
import { setSecret } from './config/secrets.ts';
import { dataDir } from './config/dirs.ts';
import { isRunning, showRunning, startDetached, takeLock, writeInstance } from './server/instance.ts';
import { install, target, watchUpdates, type Ready } from './update/update.ts';
import { notify } from './core/notify.ts';

const [cmd, arg] = process.argv.slice(2), background = process.argv.includes('--background');
process.on('unhandledRejection', (e) => console.error('[kestrel] unhandled:', e)); // first, so startup's own awaits are covered too: logged, never a silent exit

async function readHidden(prompt: string): Promise<string> {
  process.stdout.write(prompt);
  const stdin = process.stdin;
  if (stdin.isTTY) stdin.setRawMode(true);
  return new Promise((resolve) => {
    let s = '';
    stdin.on('data', (b: Buffer) => {
      for (const ch of b.toString('utf8')) {
        if (ch === '\r' || ch === '\n') { if (stdin.isTTY) stdin.setRawMode(false); stdin.pause(); process.stdout.write('\n'); return resolve(s); }
        if (ch === '\u0003') process.exit(130);
        s = ch === '\u007f' ? s.slice(0, -1) : s + ch;
      }
    });
  });
}

if (cmd === 'audit') {
  const r = verify(nodePath.join(dataDir(), 'audit.jsonl'));
  console.log(r.ok ? `Audit log OK: ${r.lines} entries, unbroken.` : `Audit log was changed at entry ${r.brokenAt}.`);
  process.exitCode = r.ok ? 0 : 1;
} else if (cmd === 'key' && (arg === 'anthropic' || arg === 'gemini')) {
  setSecret(`${arg}_api_key`, (await readHidden(`Paste your ${arg === 'gemini' ? 'Gemini' : 'Anthropic'} API key (hidden): `)).trim());
  console.log('Saved in your system keychain.');
} else if (await (background ? isRunning : showRunning)(dataDir())) { // one Kestrel at a time, so one writer for the audit log
  console.log('Kestrel is already running: opened its window.');
} else if (cmd === 'launch') {
  startDetached(dataDir(), process.argv[1]!, background ? ['--background'] : []);
} else if (!takeLock(dataDir())) { // two launches at once: only one gets the lock, so only one server and one audit writer
  console.log('Kestrel is already starting or running.');
} else {
  const app = new App();
  let browser: ReturnType<typeof openWindow>, quitting = false;
  const quit = async () => { if (quitting) return; quitting = true; setTimeout(() => process.exit(0), 3000).unref(); forget(); browser?.kill(); app.close(); await srv.close(); process.exit(0); };
  // A later window joins the first browser process and its own process exits at once, so keep the first one to close on quit.
  const show = () => { const b = openWindow(srv.openUrl, nodePath.join(app.dir, 'window')); if (!browser || browser.exitCode !== null) browser = b; };
  // Closing the window leaves Kestrel running when it has a menu bar icon, or reminders and tasks to deliver.
  // A downloaded update installs then: Kestrel quits for it, and opens again in the background if it was staying.
  let update: Ready | null = null;
  const idle = () => {
    const stay = !!(app.jobs.list.length || app.screenAccess);
    if (update) return void (app.running || apply(stay)); // mid-turn: it installs when the turn ends
    if (!stay) void quit();
  };
  const apply = async (relaunch: boolean) => { // a failed install leaves Kestrel as it was: still open if it was staying
    const u = update!; update = null;
    const ok = await install(u, target()!.place, relaunch, nodePath.join(app.dir, 'kestrel.log')).then(() => true, (e: Error) => { console.error('[kestrel] update:', e.message); return false; });
    if (ok) notify(`Updating Kestrel to ${u.version}.`);
    if (ok || !relaunch) void quit();
  };
  const srv = await startServer(app, undefined, cmd === '--no-open' ? {} : { show, onIdle: idle });
  const forget = writeInstance(app.dir, { port: Number(new URL(srv.url).port), pid: process.pid, key: srv.launchKey });
  app.screen.on('open', () => show()).on('quit', () => void (update ? apply(false) : quit()));
  const ready = () => { if (update && !srv.windows && !app.running) idle(); };
  watchUpdates(() => app.settings.autoUpdate, nodePath.join(app.dir, 'update'), (u) => { update = u; ready(); });
  app.on((e) => { if (e.type === 'turn' && !e.running) ready(); });
  void app.startScreen(); // the menu bar icon, the talk key and the buddy; it never holds up the window
  await Promise.all([app.syncMemory().catch(() => {}), app.startServers().catch((e) => console.error('[kestrel] tool servers:', e))]);
  app.startJobs();
  console.log(`Kestrel is running at ${srv.url}  (brain: ${app.settings.brain}, notes: ${app.settings.notesDir})`);
  if (cmd === '--no-open') console.log(`Open this link to start: ${srv.openUrl}`);
  else if (!background) show();
  // Closing the terminal (SIGHUP) quits cleanly too: commands run in their own process group, so the hangup no longer reaches them.
  process.on('SIGINT', quit); process.on('SIGTERM', quit); process.on('SIGHUP', quit);
}
