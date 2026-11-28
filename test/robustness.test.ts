// Things that must never stop Kestrel starting or leave a message unanswered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { App } from '../src/core/app.ts';
import { Audit, verify } from '../src/audit/log.ts';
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
