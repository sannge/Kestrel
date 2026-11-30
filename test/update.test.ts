// Automatic updates: which copy updates itself, version order, and that a download is only kept when it matches the
// release's checksum and comes from the release's own download address. A local server stands in for GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import nodePath from 'node:path';
import { fetchUpdate, install, newer, target } from '../src/update/update.ts';

test('newer compares versions, ignoring a v or V in front', () => {
  assert.ok(newer('v0.2.1', '0.2.0')); assert.ok(newer('V1.0.0', '0.9.9')); assert.ok(newer('v0.10.0', '0.9.0'));
  assert.ok(!newer('v0.2.0', '0.2.0')); assert.ok(!newer('V0.1.9', '0.2.0')); assert.ok(!newer('nightly', '0.2.0'));
  assert.ok(newer('v0.3.0', '0.3.0-beta.1'), 'a release is newer than its own beta'); assert.ok(!newer('v0.3.0-beta.1', '0.3.0'));
});

test('only a copy installed from a release updates itself', () => {
  assert.deepEqual(target('/Users/s/Applications/Kestrel.app/Contents/Resources/app', 'darwin', 'arm64'), { asset: 'Kestrel-mac-arm64.dmg', place: '/Users/s/Applications/Kestrel.app' });
  assert.equal(target('/Users/s/Applications/Kestrel.app/Contents/Resources/app', 'darwin', 'x64'), null); // the .dmg is for Apple silicon
  assert.equal(target('/Users/s/code/Kestrel', 'darwin', 'arm64'), null); // a git checkout updates with git
  const env = { LOCALAPPDATA: 'C:\\Users\\s\\AppData\\Local' };
  assert.deepEqual(target('C:\\Users\\s\\AppData\\Local\\Programs\\Kestrel', 'win32', 'x64', env), { asset: 'Kestrel-Setup.exe', place: 'C:\\Users\\s\\AppData\\Local\\Programs\\Kestrel' });
  assert.equal(target('C:\\code\\Kestrel', 'win32', 'x64', env), null);
});

async function github(files: Record<string, Buffer>, sums: string, tag = 'v0.3.0', at = '/dl/', pad = 0) {
  const srv = http.createServer((req, res) => {
    if (req.url === '/latest') return res.end(JSON.stringify({ tag_name: tag, assets: Object.entries({ ...files, 'SHA256SUMS.txt': Buffer.from(sums) }).map(([name, b]) => ({ name, size: b.length, browser_download_url: `${base}${at}${name}` })) }));
    const name = req.url!.slice(4), b = name === 'SHA256SUMS.txt' ? Buffer.from(sums) : files[name];
    res.writeHead(b ? 200 : 404).end(b && name !== 'SHA256SUMS.txt' ? Buffer.concat([b, Buffer.alloc(pad)]) : b);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  return { api: `${base}/latest`, files: `${base}/dl/`, close: () => srv.close() };
}
const hex = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const tmp = () => nodePath.join(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-update-')), 'update');

test('a newer release downloads when it matches its checksum', async () => {
  const exe = crypto.randomBytes(300_000), gh = await github({ 'Kestrel-Setup.exe': exe }, `${hex(exe)}  Kestrel-Setup.exe\n`), dir = tmp();
  try {
    const r = await fetchUpdate('Kestrel-Setup.exe', dir, '0.2.0', gh.api, gh.files);
    assert.equal(r?.version, '0.3.0'); assert.ok(fs.readFileSync(r!.file).equals(exe)); assert.equal(r!.sha, hex(exe));
    assert.equal(await fetchUpdate('Kestrel-Setup.exe', dir, '0.3.0', gh.api, gh.files), null); // already up to date
  } finally { gh.close(); }
});

test('a download that does not match, or comes from elsewhere, is never kept', async () => {
  const exe = Buffer.from('not the real setup'), dir = tmp();
  let gh = await github({ 'Kestrel-Setup.exe': exe }, `${'0'.repeat(64)}  Kestrel-Setup.exe\n`);
  try { await assert.rejects(fetchUpdate('Kestrel-Setup.exe', dir, '0.2.0', gh.api, gh.files), /did not match/); } finally { gh.close(); }
  assert.deepEqual(fs.readdirSync(dir), []);
  gh = await github({ 'Kestrel-Setup.exe': exe }, `${hex(exe)}  Kestrel-Setup.exe\n`, 'v0.3.0', '/elsewhere/');
  try { await assert.rejects(fetchUpdate('Kestrel-Setup.exe', dir, '0.2.0', gh.api, gh.files), /no usable/); } finally { gh.close(); }
  gh = await github({ 'Kestrel-Setup.exe': exe }, `${hex(exe)}  Kestrel-mac-arm64.dmg\n`);
  try { await assert.rejects(fetchUpdate('Kestrel-Setup.exe', dir, '0.2.0', gh.api, gh.files), /no checksum/); } finally { gh.close(); }
});

test('a download bigger than GitHub said leaves nothing behind', async () => {
  const exe = crypto.randomBytes(1000), dir = tmp(), gh = await github({ 'Kestrel-Setup.exe': exe }, `${hex(exe)}  Kestrel-Setup.exe\n`, 'v0.3.0', '/dl/', 70_000);
  try { await assert.rejects(fetchUpdate('Kestrel-Setup.exe', dir, '0.2.0', gh.api, gh.files), /bigger than GitHub said/); } finally { gh.close(); }
  assert.deepEqual(fs.readdirSync(dir), [], 'no .part file is left');
});

test("an installer that can't start fails the install instead of crashing Kestrel", async () => {
  const dir = tmp(); fs.mkdirSync(dir, { recursive: true });
  const file = nodePath.join(dir, 'Kestrel-Setup.exe'), body = Buffer.from('not a program');
  fs.writeFileSync(file, body, { mode: 0o600 }); // not executable: spawn emits 'error' (EACCES)
  await assert.rejects(install({ version: '9.9.9', file, sha: hex(body) }, dir, false, nodePath.join(dir, 'log'), process.pid, 'win32'), /EACCES|UNKNOWN|ENOENT/);
  fs.rmSync(nodePath.dirname(dir), { recursive: true, force: true });
});
