// The desktop pieces: one running copy per user, sign-in pages limited to the providers, embedding settings checked,
// the vector index rebuilt when the embedding model changes, and model files refused when their checksum is wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import nodePath from 'node:path';
import { App } from '../src/core/app.ts';
import { startServer } from '../src/server/http.ts';
import { isRunning, showRunning, writeInstance } from '../src/server/instance.ts';
import { isProviderPage } from '../src/brains/accounts.ts';
import { cleanEmbed } from '../src/config/dirs.ts';
import { Memory } from '../src/memory/store.ts';
import { HashEmbedder, LOCAL_MODEL, fetchLocalModel, type Embedder } from '../src/memory/embed.ts';

const tmp = () => fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-desk-'));

test('a second launch reopens the running window only with the launch key, and quits when the window is gone', async (t) => {
  const dir = tmp();
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ notesDir: nodePath.join(dir, 'notes') }));
  let shown = 0, idle = 0;
  const app = new App(dir), srv = await startServer(app, 0, { show: () => shown++, onIdle: () => idle++, idleMs: 50 });
  t.after(async () => { app.close(); await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const port = Number(new URL(srv.url).port), forget = writeInstance(dir, { port, pid: process.pid, key: srv.launchKey });
  assert.equal(await showRunning(dir), true); assert.equal(shown, 1);
  assert.equal(await isRunning(dir), true); assert.equal(shown, 1, 'a start at login only asks, it opens no window');
  writeInstance(dir, { port, pid: process.pid, key: 'wrong' });
  assert.equal(await showRunning(dir), false, 'a wrong key is refused'); assert.equal(shown, 1);
  const closed = await new Promise<number>((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => r(p)); }); });
  writeInstance(dir, { port: closed, pid: process.pid, key: srv.launchKey });
  assert.equal(await showRunning(dir), false, 'a stale file means none is running');
  assert.equal(fs.existsSync(nodePath.join(dir, 'instance.json')), false, 'a file nothing listens behind (a crash, its pid maybe reused) is cleared');
  // A launch that starts while this one finds the old file refused keeps its own file.
  writeInstance(dir, { port: closed, pid: 1, key: 'old' });
  const real = globalThis.fetch, fresh = { port, pid: process.pid, key: srv.launchKey };
  globalThis.fetch = async () => { writeInstance(dir, fresh); throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
  try { assert.equal(await showRunning(dir), false); } finally { globalThis.fetch = real; }
  assert.deepEqual(JSON.parse(fs.readFileSync(nodePath.join(dir, 'instance.json'), 'utf8')), fresh, "a newer launch's instance file is not cleared");
  forget(); assert.equal(fs.existsSync(nodePath.join(dir, 'instance.json')), false);
  await new Promise((r) => setTimeout(r, 600)); // a launch with no window ever connected still ends
  assert.ok(idle >= 1);
});

test('sign-in pages open only on the providers own https sites', () => {
  for (const u of ['https://claude.ai/oauth/authorize?x=1', 'https://auth.openai.com/oauth', 'https://chatgpt.com/auth']) assert.equal(isProviderPage(u), true, u);
  for (const u of ['http://claude.ai/', 'https://claude.ai.evil.example/', 'https://evilopenai.com/', 'javascript:alert(1)', 'nope']) assert.equal(isProviderPage(u), false, u);
});

test('embedding settings are checked before they are saved', () => {
  assert.deepEqual(cleanEmbed(undefined), { kind: 'builtin' });
  assert.deepEqual(cleanEmbed({ kind: 'basic', url: 'x' }), { kind: 'basic' });
  assert.deepEqual(cleanEmbed({ kind: 'endpoint', url: 'http://127.0.0.1:11434/v1', model: 'nomic-embed-text', dim: 768 }), { kind: 'endpoint', url: 'http://127.0.0.1:11434/v1', model: 'nomic-embed-text', dim: 768 });
  for (const bad of [{ url: 'file:///etc/passwd', dim: 768 }, { url: 'http://x', dim: 3 }, { url: 'http://x', dim: 1.5 }, { url: 'http://x', dim: 768, model: '' }]) {
    assert.throws(() => cleanEmbed({ kind: 'endpoint', model: 'm', ...bad }));
  }
});

test('changing the embedding model rebuilds the index from the notes', async () => {
  const dir = tmp(), notes = nodePath.join(dir, 'Notes'), dbFile = nodePath.join(dir, 'm.db');
  try {
    fs.mkdirSync(notes); fs.writeFileSync(nodePath.join(notes, 'car.md'), 'The Civic needs an oil change.');
    let m = new Memory({ dbFile, notesDir: notes });
    assert.equal((await m.sync()).indexed, 1); m.close();
    const other: Embedder = { id: 'other-8', dim: 8, embed: async (ts) => ts.map(() => new Float32Array(8).fill(0.5)) };
    m = new Memory({ dbFile, notesDir: notes, embedder: other });
    assert.equal((await m.sync()).indexed, 1, 'a new model means every note is embedded again');
    assert.equal((await m.search('civic oil', 3))[0]?.path, 'car.md'); m.close();
    m = new Memory({ dbFile, notesDir: notes, embedder: new HashEmbedder() });
    assert.equal((await m.sync()).indexed, 1); m.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('model files whose checksum differs are never saved', async () => {
  const dir = tmp();
  try {
    const fake = (async () => new Response('not the model')) as unknown as typeof fetch;
    await assert.rejects(fetchLocalModel(dir, fake), /checksum/);
    const first = Object.keys(LOCAL_MODEL.files)[0]!;
    assert.equal(fs.existsSync(nodePath.join(dir, ...LOCAL_MODEL.repo.split('/'), first)), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('open at login starts this copy in the background, through Kestrel.app on a Mac', async () => {
  const { loginCommand, plist, openAtLogin, setOpenAtLogin, plistFile } = await import('../src/config/login.ts');
  assert.deepEqual(loginCommand('/Users/a/Applications/Kestrel.app/Contents/Resources/app/bin/kestrel.mjs', 'darwin'), ['/usr/bin/open', '-g', '-a', '/Users/a/Applications/Kestrel.app', '--args', '--background']);
  assert.deepEqual(loginCommand('C:\\K\\bin\\kestrel.mjs', 'win32').slice(-3), ['C:\\K\\bin\\kestrel.mjs', 'launch', '--background']);
  assert.match(plist(['/a & b']), /<string>\/a &amp; b<\/string>.*RunAtLoad/s);
  const home = tmp();
  try {
    assert.equal(openAtLogin('darwin', home), false);
    setOpenAtLogin(true, 'darwin', home); assert.equal(openAtLogin('darwin', home), true); assert.match(fs.readFileSync(plistFile(home), 'utf8'), /--background/);
    setOpenAtLogin(false, 'darwin', home); assert.equal(openAtLogin('darwin', home), false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('the notes keep _raw read-only: nothing writes there, even with nothing set in Settings', async (t) => {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-raw-')), notes = nodePath.join(dir, 'notes');
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ notesDir: notes }));
  const app = new App(dir); t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const r = await app.session.call('write_file', { path: nodePath.join(notes, '_raw', 'a.md'), content: 'x' }, new AbortController().signal);
  assert.equal(r.ok, false); assert.match(r.text, /read-only/);
  assert.equal(fs.existsSync(nodePath.join(notes, '_raw', 'a.md')), false);
});
