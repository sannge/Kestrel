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
  for (const f of ['app.js', 'md.js', 'voice.js', 'mic.js', 'settings.js']) {
    const r = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: fs.readFileSync(nodePath.join('web', f)) });
    assert.equal(r.status, 0, `${f}: ${r.stderr}`);
  }
  const { markdown } = await import('../web/md.js' as string);
  assert.equal(markdown('<img src=x onerror=alert(1)> **hi** [x](javascript:alert(1))'), '<p>&lt;img src=x onerror=alert(1)&gt; <strong>hi</strong> [x](javascript:alert(1))</p>');
});
