// kestrel                  start and open the window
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

const [cmd, arg] = process.argv.slice(2);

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
} else {
  const app = new App(), srv = await startServer(app);
  await app.memory.sync().catch(() => {});
  console.log(`Kestrel is running at ${srv.url}  (brain: ${app.settings.brain}, notes: ${app.settings.notesDir})`);
  if (cmd === '--no-open') console.log(`Open this link to start: ${srv.openUrl}`);
  else openWindow(srv.openUrl, nodePath.join(app.dir, 'window'));
  const quit = async () => { app.close(); await srv.close(); process.exit(0); };
  process.on('SIGINT', quit); process.on('SIGTERM', quit);
}
