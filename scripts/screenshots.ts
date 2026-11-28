// Renders the real app with demo notes in headless Chrome and saves the README screenshots to docs/screenshots.
// No keys, no sign-ins, no personal data: a throwaway home folder holds everything. Uses the built-in model (downloads 34 MB). Run in CI (needs Chrome):
//   CHROME=/usr/bin/google-chrome node scripts/screenshots.ts
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { spawn } from 'node:child_process';

const home = nodePath.join(fs.realpathSync(os.tmpdir()), 'home', 'you'); // a plain-looking path, since Settings shows it
fs.rmSync(home, { recursive: true, force: true });
process.env.HOME = process.env.USERPROFILE = home; process.env.KESTREL_HOME = nodePath.join(home, '.kestrel');
const notes = nodePath.join(home, 'Documents', 'Kestrel Notes'), out = nodePath.join(import.meta.dirname, '..', 'docs', 'screenshots');
const corpus = JSON.parse(fs.readFileSync(new URL('../bench/memory-corpus.json', import.meta.url), 'utf8')) as { notes: Record<string, string> };
fs.mkdirSync(notes, { recursive: true }); fs.mkdirSync(process.env.KESTREL_HOME, { recursive: true }); fs.mkdirSync(out, { recursive: true });
for (const [id, text] of Object.entries(corpus.notes)) fs.writeFileSync(nodePath.join(notes, `${id}.md`), `# ${id.replace(/-/g, ' ')}\n\n${text}\n`);
fs.writeFileSync(nodePath.join(home, 'Documents', 'budget.txt'), 'rent 1200\n');
fs.writeFileSync(nodePath.join(process.env.KESTREL_HOME, 'settings.json'), JSON.stringify({ notesDir: notes, embed: { kind: 'builtin' } }));

const { App } = await import('../src/core/app.ts');
const { startServer } = await import('../src/server/http.ts');
const { Helper } = await import('../src/screen/helper.ts');
// The screen helper is native (Mac or Windows); the test stand-in answers for it here, as a Mac with both permissions on.
Object.assign(process.env, { FAKE_PLATFORM: 'mac', FAKE_QUIET: '1' });
const helper = new Helper(process.execPath, ['--disable-warning=ExperimentalWarning', nodePath.join(import.meta.dirname, '..', 'test', 'fixtures', 'fake-helper.ts')]);
const app = new App(undefined, helper), srv = await startServer(app, 0);
await Promise.all([app.syncMemory(), app.startScreen()]);

const profile = nodePath.join(home, 'chrome');
const chrome = spawn(process.env.CHROME ?? 'google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let port = '';
for (let i = 0; i < 100 && !port; i++, await sleep(200)) { try { port = fs.readFileSync(nodePath.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]!; } catch { /* not yet */ } }
const page = ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]).find((t) => t.type === 'page')!;
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const waiting = new Map<number, (v: any) => void>();
ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); waiting.get(d.id)?.(d.result); waiting.delete(d.id); };
const cdp = (method: string, params: object = {}) => new Promise<any>((r) => { const id = ++seq; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = (expression: string) => cdp('Runtime.evaluate', { expression, awaitPromise: true });
const shot = async (name: string) => {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(nodePath.join(out, `${name}.png`), Buffer.from(data, 'base64')); console.log(`saved ${name}.png`);
};

await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 2, mobile: false });
await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
await cdp('Page.navigate', { url: srv.openUrl }); await sleep(2500);
// Real tool calls through Kestrel's door in Auto: reads and a note edit just run (backed up), replacing a file elsewhere asks first.
const tool = (name: string, args: object) => `fetch('/api/live/tool', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ name, args })}) })`;
await js(`${tool('search_memory', { query: 'when is the car due for service' })}.then((r) => r.json())`);
await js(`${tool('read_file', { path: '~/Documents/Kestrel Notes/car.md' })}.then((r) => r.json())`);
void js(tool('run_command', { command: 'ls ~/Documents' }));
await js(`${tool('write_file', { path: '~/Documents/Kestrel Notes/car.md', mode: 'replace', content: '# car\n\nOil change booked for Saturday at 9.\n' })}.then((r) => r.json())`);
void js(`${tool('write_file', { path: '~/Documents/budget.txt', mode: 'replace', content: 'rent 1250\n' })}`);
await sleep(1500);
await js(`document.querySelector('#mem-q').value = 'when does the vehicle need maintenance'; document.querySelector('#mem-form').requestSubmit();`);
await sleep(1500); await shot('main');
// The rendered window, styles inlined, for the design audit (npx impeccable detect) that runs after this in CI.
if (process.env.AUDIT_HTML) {
  const html = (await js('document.documentElement.outerHTML')).result.value as string, css = fs.readFileSync(new URL('../web/app.css', import.meta.url), 'utf8');
  fs.writeFileSync(process.env.AUDIT_HTML, `<!doctype html>${html.replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css}</style>`)}`);
}
await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await sleep(500); await shot('main-dark');
await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
await js(`document.querySelector('#open-settings').click()`); await sleep(6000); await shot('settings');
await js(`document.querySelector('#mem-set').scrollIntoView({ block: 'start' })`); await sleep(500); await shot('settings-memory');
await js(`document.querySelector('#voice-set').scrollIntoView({ block: 'start' })`); await sleep(500); await shot('settings-screen');
// The built-in guide, with the permission modes opened.
await js(`document.querySelector('#settings').close(); document.querySelector('#open-guide').click()`); await sleep(1000);
await js(`[...document.querySelectorAll('#guide summary')].find((s) => /^Permissions/.test(s.textContent)).click()`); await sleep(500); await shot('guide');

ws.close(); chrome.kill(); app.close(); await srv.close();
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
