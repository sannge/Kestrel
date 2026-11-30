// Things that must never stop Kestrel starting or leave a message unanswered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { App } from '../src/core/app.ts';
import { Audit, redact, verify } from '../src/audit/log.ts';
import { cleanNotesDir, loadSettings, saveSettings } from '../src/config/dirs.ts';

const tmp = () => fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-rb-'));

test('a damaged last audit line is reported, not fatal', () => {
  const dir = tmp(), file = nodePath.join(dir, 'audit.jsonl');
  new Audit(file).write({ kind: 'turn', note: 'one' });
  fs.appendFileSync(file, '{"body":"half a li');
  new Audit(file).write({ kind: 'turn', note: 'after the crash' });
  assert.deepEqual(verify(file), { ok: false, lines: 2, brokenAt: 2 }); assert.equal(fs.readFileSync(file, "utf8").trimEnd().split("\n").length, 3);
  fs.rmSync(dir, { recursive: true });
});

test('settings: bad values fall back per field, saves are whole files, folders must be full paths', () => {
  const dir = tmp(), home = '/home/you';
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ notesDir: '', brain: 'gpt-hack', port: 5000 }));
  const s = loadSettings(dir, home);
  assert.equal(s.notesDir, nodePath.join(home, 'Documents', 'Kestrel Notes')); assert.equal(s.brain, 'claude'); assert.equal(s.port, 5000);
  saveSettings(s, dir); assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  assert.throws(() => cleanNotesDir('', home)); assert.throws(() => cleanNotesDir('notes', home));
  assert.equal(cleanNotesDir('~/Notes', home), nodePath.normalize('/home/you/Notes'));
  fs.rmSync(dir, { recursive: true });
});

test('a message with no API key gets an error, not silence', async (t) => {
  const dir = tmp(), saved = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ brain: 'api', notesDir: nodePath.join(dir, 'notes'), embed: { kind: 'basic' } }));
  const app = new App(dir), events: { type: string; running?: boolean }[] = [];
  t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); if (saved) process.env.ANTHROPIC_API_KEY = saved; });
  app.on((e) => events.push(e));
  try { if (app.brain()) return t.skip('this machine has an Anthropic key in its keychain'); } catch { /* expected: no key */ }
  await app.send('hello');
  assert.ok(events.some((e) => e.type === 'error'), 'an error event');
  assert.equal(app.running, false);
});

test('the audit check is done once, then kept up to date as Kestrel appends', () => {
  const dir = tmp(), file = nodePath.join(dir, 'a.jsonl'), a = new Audit(file);
  a.write({ kind: 'turn', note: 'one' });
  assert.deepEqual(a.verified, { ok: true, lines: 1 });
  a.write({ kind: 'turn', note: 'two' }); a.write({ kind: 'turn', note: 'three' });
  assert.deepEqual(a.verified, verify(file), 'the same answer as a full walk');
  fs.rmSync(dir, { recursive: true });
});

test('an audit line that could not be written (disk full, a locked file) does not break the chain for the next ones', () => {
  const dir = tmp(), file = nodePath.join(dir, 'a.jsonl'), a = new Audit(file), real = fs.appendFileSync;
  a.write({ kind: 'turn', note: 'one' });
  fs.appendFileSync = () => { throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); };
  try { assert.throws(() => a.write({ kind: 'turn', note: 'lost' }), /no space/); } finally { fs.appendFileSync = real; }
  a.write({ kind: 'turn', note: 'two' });
  assert.deepEqual(verify(file), { ok: true, lines: 2 }); assert.deepEqual(a.verified, { ok: true, lines: 2 });
  fs.rmSync(dir, { recursive: true });
});

test('a scheduled task that errored is not announced as finished', async (t) => {
  const dir = tmp(), saved = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ brain: 'api', notesDir: nodePath.join(dir, 'notes'), embed: { kind: 'basic' } }));
  const app = new App(dir), notes: string[] = [];
  t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); if (saved) process.env.ANTHROPIC_API_KEY = saved; });
  try { if (app.brain()) return t.skip('this machine has an Anthropic key in its keychain'); } catch { /* expected: no key */ }
  app.notice = (text: string) => void notes.push(text);
  const at = new Date(Date.now() + 60_000);
  app.jobs.add('task', 'tidy the notes', at.toISOString());
  app.tick(new Date(at.getTime() + 1000));
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(notes, ["Scheduled task didn't finish: tidy the notes"]);
});

test('speaking while a task runs is answered aloud, not dropped', async () => {
  const { Talk } = await import('../src/core/talk.ts'), { EventEmitter } = await import('node:events');
  const said: string[] = [], events: { type: string; text?: string }[] = [];
  const screen = Object.assign(new EventEmitter(), { call: async (what: string, a: { text?: string }) => { if (what === 'say' && a.text) said.push(a.text); } });
  const app = { screen, running: true, history: [], settings: { wake: false }, emit: (e: { type: string }) => events.push(e), send: async () => { throw new Error('Still working on the last message.'); } };
  const talk = new Talk(app as never);
  talk.listening = true; screen.emit('heard', { text: 'what time is it', final: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(events.some((e) => e.type === 'status' && /still working/i.test(e.text!)));
  assert.match(said.join(' '), /still working/i);
});

test("reminders that can't be saved are logged, not a crash from the timer", (t) => {
  const dir = tmp(), err = console.error, logged: string[] = [];
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ brain: 'api', notesDir: nodePath.join(dir, 'notes'), embed: { kind: 'basic' } }));
  fs.writeFileSync(nodePath.join(dir, 'jobs.json'), JSON.stringify([{ id: 'abcd1234', kind: 'remind', text: 'x', at: new Date(Date.now() - 1000).toISOString() }]));
  fs.mkdirSync(nodePath.join(dir, `jobs.json.${process.pid}.tmp`)); // the save's temp file can't be written (EISDIR)
  const app = new App(dir); app.notice = () => {}; console.error = (...a: unknown[]) => void logged.push(a.join(' '));
  t.after(() => { console.error = err; app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  app.startJobs(60_000);
  assert.match(logged.join('\n'), /reminders: EISDIR/);
});

test('reloading tool servers takes the tools of a removed server out of the chat', async (t) => {
  const dir = tmp(), file = nodePath.join(dir, 'mcp.json');
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ brain: 'api', notesDir: nodePath.join(dir, 'notes'), embed: { kind: 'basic' } }));
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { echo: { command: process.execPath, args: ['--disable-warning=ExperimentalWarning', nodePath.resolve('test/fixtures/echo-server.ts')] } } }));
  const app = new App(dir);
  t.after(async () => { app.close(); await app.servers.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await app.startServers();
  assert.ok(app.session.tools.has('echo__echo'));
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { echo: { disabled: true } } }));
  await app.startServers();
  assert.ok(!app.session.tools.has('echo__echo') && app.session.tools.has('read_file'), 'its tools left; Kestrel\'s own stayed');
});

test('keys and tokens inside a logged value are redacted from the audit log', () => {
  const dir = tmp(), file = nodePath.join(dir, 'a.jsonl'), key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
  new Audit(file).write({ kind: 'check', tool: 'run_command', args: { command: `curl -H "x-api-key: ${key}" -H "Authorization: Bearer ghx.abcdefghijklmnopqrstu" https://api.example.com` } });
  new Audit(file).write({ kind: 'turn', note: `api: my key is ${key}, save it` });
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes(key) && !text.includes('ghx.abcdefghijklmnopqrstu'), text);
  assert.match(text, /Bearer \[redacted\]/); assert.deepEqual(verify(file), { ok: true, lines: 2 });
  const deep = JSON.stringify(redact({ args: { a: { b: { c: { d: { api_key: key, note: `Bearer ${key}` } } } } } }));
  assert.ok(!deep.includes(key), `a key nested deep in a tool server's arguments is not logged: ${deep}`);
  fs.rmSync(dir, { recursive: true });
});

test('a model or key changed while a message runs counts from the next message', async (t) => {
  const dir = tmp();
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ brain: 'local', notesDir: nodePath.join(dir, 'notes'), embed: { kind: 'basic' } }));
  const app = new App(dir); t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const old = app.brain(); let finish = () => {};
  old.turn = () => new Promise<void>((r) => (finish = r));
  const done = app.send('hello');
  app.forgetBrains(); // Settings saved a new model mid-turn
  assert.equal(app.brain(), old, 'the running turn keeps its brain');
  finish(); await done;
  assert.notEqual(app.brain(), old, 'the next message gets a fresh brain with the new settings');
});

test('a brain picked while a message runs still lets that message be saved', async (t) => {
  const dir = tmp();
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ brain: 'local', notesDir: nodePath.join(dir, 'notes'), embed: { kind: 'basic' } }));
  const app = new App(dir); t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let finish = () => {};
  app.brain().turn = () => new Promise<void>((r) => (finish = r));
  const done = app.send('remember this turn');
  app.settings.brain = 'gemini'; // Settings saved another brain mid-turn
  finish(); await done;
  const saved = JSON.parse(fs.readFileSync(nodePath.join(dir, 'chat.json'), 'utf8'));
  assert.equal(saved.brain, 'local'); assert.equal(saved.history[0].text, 'remember this turn');
});

test('tool servers that connect while a message runs join the chat once it ends', async (t) => {
  const dir = tmp(), file = nodePath.join(dir, 'mcp.json');
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ brain: 'local', notesDir: nodePath.join(dir, 'notes'), embed: { kind: 'basic' } }));
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { echo: { command: process.execPath, args: ['--disable-warning=ExperimentalWarning', nodePath.resolve('test/fixtures/echo-server.ts')] } } }));
  const app = new App(dir);
  t.after(async () => { app.close(); await app.servers.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let finish = () => {};
  app.brain().turn = () => new Promise<void>((r) => (finish = r));
  const done = app.send('hello'); // typed while the servers were still starting (or during a Reconnect)
  await app.startServers();
  assert.ok(!app.session.tools.has('echo__echo'), 'the running message keeps the tools it started with');
  finish(); await done;
  assert.ok(app.session.tools.has('echo__echo'), 'the next message has them');
});

test('two quick Reconnects leave one copy of each tool server running, not two', async (t) => {
  const dir = tmp(), file = nodePath.join(dir, 'mcp.json'), pids = nodePath.join(dir, 'pids.txt');
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ brain: 'api', notesDir: nodePath.join(dir, 'notes'), embed: { kind: 'basic' } }));
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { echo: { command: process.execPath, args: ['--disable-warning=ExperimentalWarning', nodePath.resolve('test/fixtures/echo-server.ts')], env: { ECHO_PIDS: pids } } } }));
  const app = new App(dir);
  t.after(async () => { app.close(); await app.servers.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await Promise.all([app.startServers(), app.startServers()]);
  const alive = fs.readFileSync(pids, 'utf8').split('\n').filter(Boolean).filter((p) => { try { process.kill(Number(p), 0); return true; } catch { return false; } });
  assert.equal(fs.readFileSync(pids, 'utf8').split('\n').filter(Boolean).length, 2, 'both presses started one');
  assert.equal(alive.length, 1, 'the older one was closed');
  assert.ok(app.session.tools.has('echo__echo') && app.servers.status[0]?.ok);
});

// Windows doesn't hand a pipe to a grandchild this way, so the late writer has no output there.
test('a screen helper reply that comes in just after the helper exits still answers the call', { skip: process.platform === 'win32' }, async (t) => {
  const { Helper } = await import('../src/screen/helper.ts');
  // The helper exits at once; something it left holding its output writes the reply a moment later.
  const late = `setTimeout(() => process.stdout.write(JSON.stringify({ id: 1, ok: true, result: { n: 1 } }) + '\\n'), 300)`;
  const h = new Helper(process.execPath, ['-e', `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(late)}], { stdio: ['ignore', 'inherit', 'ignore'] }).unref();`]);
  t.after(() => h.close());
  assert.deepEqual(await h.call('look'), { n: 1 });
});
