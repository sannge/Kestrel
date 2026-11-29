// The local server: only its own page, on its own host name, with the launch token, can drive Kestrel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import nodePath from 'node:path';
import { App } from '../src/core/app.ts';
import { startServer } from '../src/server/http.ts';

function req(url: string, { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const r = http.request(url, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = ''; res.on('data', (c) => (text += c)); res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }));
    });
    r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
  });
}

test('launch token, host check, same-origin writes and security headers', async (t) => {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-srv-'));
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ notesDir: nodePath.join(dir, 'notes') }));
  const app = new App(dir), srv = await startServer(app, 0);
  t.after(async () => { app.close(); await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  assert.equal((await req(`${srv.url}/`)).status, 403, 'no cookie, no page');
  assert.equal((await req(`${srv.url}/open?t=wrong`)).status, 403);
  const link = srv.openUrl, open = await req(link);
  assert.equal((await req(link)).status, 403, 'an open link works once');
  assert.ok(!String(open.headers['set-cookie']).includes(new URL(link).searchParams.get('t')!), 'the cookie is not the link');
  assert.equal(open.status, 302);
  const cookie = String(open.headers['set-cookie']).split(';')[0]!;
  assert.match(String(open.headers['set-cookie']), /HttpOnly; SameSite=Strict/);

  const page = await req(`${srv.url}/`, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(String(page.headers['content-security-policy']), /script-src 'self';/);
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal((await req(`${srv.url}/`, { headers: { cookie, host: 'evil.example:80' } })).status, 421, 'DNS rebinding is refused');
  assert.equal((await req(`${srv.url}/../package.json`, { headers: { cookie } })).status, 405, 'only listed files are served');

  const state = JSON.parse((await req(`${srv.url}/api/state`, { headers: { cookie } })).text);
  assert.equal(state.brain, 'claude'); assert.equal(state.audit.ok, true);
  assert.equal((await req(`${srv.url}/api/brain`, { method: 'POST', headers: { cookie, origin: 'https://evil.example' }, body: { id: 'api' } })).status, 405, 'a page elsewhere cannot post');
  assert.equal((await req(`${srv.url}/api/brain`, { method: 'POST', headers: { cookie, origin: srv.url }, body: { id: 'api' } })).status, 200);
  assert.equal((await req(`${srv.url}/api/brain`, { method: 'POST', headers: { cookie, origin: srv.url }, body: { id: 'gpt-hack' } })).status, 400);
  assert.equal((await req(`${srv.url}/api/settings`, { method: 'POST', headers: { cookie, origin: srv.url }, body: { notesDir: '' } })).status, 500, 'an empty notes folder is refused');
  assert.equal(app.settings.notesDir, nodePath.join(dir, 'notes'), 'and nothing changed');
  assert.equal((await req(`${srv.url}/mcp`, { method: 'POST', headers: { authorization: 'Bearer nope' }, body: {} })).status, 409, 'no turn, no tools');
  const live = () => req(`${srv.url}/api/live/tool`, { method: 'POST', headers: { cookie, origin: srv.url }, body: { name: 'read_file', args: { path: '~/.ssh/id_rsa' } } });
  assert.equal((await live()).status, 409, 'no voice session, no voice tools');
  app.live = { session: app.session, stop: new AbortController() };
  assert.match(JSON.parse((await live()).text).text, /^Blocked/, 'voice tool calls go through the same door');
  app.reset();
  assert.equal((await live()).status, 409, 'New chat ends the voice session\'s tools');
});

test('every web file parses', async () => {
  for (const f of ['app.js', 'md.js', 'viz.js', 'voice.js', 'mic.js', 'settings.js']) {
    const r = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: fs.readFileSync(nodePath.join('web', f)) });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
  const { markdown } = await import('../web/md.js' as string);
  assert.equal(markdown('<img src=x onerror=alert(1)> **hi** [x](javascript:alert(1))'), '<p>&lt;img src=x onerror=alert(1)&gt; <strong>hi</strong> [x](javascript:alert(1))</p>');
});

test('a chat carries on after a restart, taint included, until New chat', async (t) => {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-chat-'));
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ notesDir: nodePath.join(dir, 'notes') }));
  fs.writeFileSync(nodePath.join(dir, 'chat.json'), JSON.stringify({ v: 1, brain: 'claude', state: 'sess-1', history: [{ who: 'user', text: 'hi' }, { who: 'bot', text: 'hello' }], taint: { private: ['a.txt'], untrusted: ['example.com'] } }));
  const app = new App(dir);
  t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.deepEqual(app.history.map((l) => l.text), ['hi', 'hello']);
  assert.deepEqual(app.session.taint.state, { private: ['a.txt'], untrusted: ['example.com'] }, 'reopening never makes a tainted chat look clean');
  assert.equal(app.brain('claude').save(), 'sess-1', 'the brain carries on the same conversation');
  app.reset();
  assert.equal(fs.existsSync(nodePath.join(dir, 'chat.json')), false);
  assert.equal(app.history.length, 0);
  fs.writeFileSync(nodePath.join(dir, 'chat.json'), '{"v":1,"history":"nope"}');
  const again = new App(dir); assert.equal(again.history.length, 0, "a damaged file is ignored"); again.close();
});

test('a due reminder shows in the chat', async (t) => {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-tick-'));
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ notesDir: nodePath.join(dir, 'notes') }));
  const app = new App(dir), seen: string[] = [];
  t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  app.on((e) => { if (e.type === 'status') seen.push(e.text); });
  const at = new Date(Date.now() + 60_000);
  app.jobs.add('remind', 'stand up', at.toISOString());
  app.tick(new Date(at.getTime() + 1000));
  assert.deepEqual(seen, ['Reminder: stand up']);
  assert.equal(app.jobs.list.length, 0);
});

test('settings: a bad mode changes nothing; the local model test is routed; a stuck request never holds up close', async (t) => {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-srv-'));
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ notesDir: nodePath.join(dir, 'notes') }));
  const app = new App(dir), srv = await startServer(app, 0);
  t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const cookie = String((await req(srv.openUrl)).headers['set-cookie']).split(';')[0]!;
  const post = (p: string, body: unknown) => req(`${srv.url}${p}`, { method: 'POST', headers: { cookie, origin: srv.url }, body });
  const before = JSON.stringify(app.settings);
  assert.equal((await post('/api/settings', { model: 'claude-other', mode: 'bogus', buddy: !app.settings.buddy })).status, 400);
  assert.equal(JSON.stringify(app.settings), before, 'validated before anything changed');
  const lt = await post('/api/accounts/local-test', { local: { url: 'http://127.0.0.1:9/v1', model: 'qwen3' } });
  assert.equal(lt.status, 200); assert.equal(JSON.parse(lt.text).ok, false);
  const stuck = http.request(`${srv.url}/api/send`, { method: 'POST', headers: { cookie, origin: srv.url, 'content-length': '100' } });
  stuck.on('error', () => {}); stuck.write('{'); // a body that never ends
  await new Promise((r) => setTimeout(r, 50));
  const t0 = Date.now(); await srv.close();
  assert.ok(Date.now() - t0 < 1000, 'close cuts in-flight requests');
});

test('the Settings Test endpoint answers bad or huge bodies with an error, not a crash', async (t) => {
  const { bridgeServer } = await import('../src/core/checks.ts'), { McpBridge } = await import('../src/brains/mcp.ts');
  const srv = bridgeServer(new McpBridge());
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp`;
  const raw = (data: string) => new Promise<number>((resolve) => { const r = http.request(url, { method: 'POST' }, (res) => { res.resume(); resolve(res.statusCode!); }); r.on('error', () => resolve(-1)); r.end(data); });
  assert.equal(await raw('x'), 400);
  assert.ok([413, -1].includes(await raw('x'.repeat(2_000_000))), 'too big is cut off');
  assert.equal(await raw('{}'), 409, 'still serving, and no turn means no tools');
});

test('one Kestrel per data folder: the lock holds against a live owner, and a dead or reused pid is stale', async (t) => {
  const { takeLock, writeInstance } = await import('../src/server/instance.ts');
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-lock-')), lock = nodePath.join(dir, 'kestrel.lock');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const release = takeLock(dir);
  assert.ok(release); assert.equal(takeLock(dir), null, 'a second launch does not get it');
  release(); assert.equal(fs.existsSync(lock), false);
  const dead = spawnSync(process.execPath, ['-e', '0']).pid!;
  fs.writeFileSync(lock, String(dead));
  const again = takeLock(dir); assert.ok(again, 'a dead owner is stale'); again();
  fs.writeFileSync(lock, String(process.ppid)); // alive
  assert.equal(takeLock(dir), null, 'a fresh lock of a live process holds');
  const old = new Date(Date.now() - 120_000); fs.utimesSync(lock, old, old);
  const forget = writeInstance(dir, { port: 1, pid: process.ppid, key: 'k' });
  assert.equal(takeLock(dir), null, 'an old lock whose Kestrel is running holds');
  forget();
  const reused = takeLock(dir); assert.ok(reused, 'an old lock with no matching instance is a reused pid'); reused();
});

test('a cancelled sign-in never reports failed over the newer one', async (t) => {
  const { accountRoutes } = await import('../src/server/accounts.ts');
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-login-')), stub = nodePath.join(dir, 'codex.sh'), was = process.env.KESTREL_CODEX;
  fs.writeFileSync(stub, '#!/bin/sh\nexec sleep 0.5\n', { mode: 0o755 });
  process.env.KESTREL_CODEX = stub;
  t.after(() => { if (was === undefined) delete process.env.KESTREL_CODEX; else process.env.KESTREL_CODEX = was; fs.rmSync(dir, { recursive: true, force: true }); });
  const states: string[] = [], routes = accountRoutes({ emit: (e: { state: string }) => states.push(e.state) } as unknown as App);
  await routes('/api/accounts/login', { id: 'chatgpt' });
  await routes('/api/accounts/login', { id: 'chatgpt' }); // cancels the first
  await new Promise((r) => setTimeout(r, 1000));
  assert.deepEqual(states, ['started', 'started', 'done']);
});
