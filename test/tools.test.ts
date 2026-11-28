// The newer tools: skills, forgetting facts, file search, open, web search results, and the user's own tool servers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { Session, type KEvent } from '../src/core/session.ts';
import { Memory } from '../src/memory/store.ts';
import { Audit } from '../src/audit/log.ts';
import { HashEmbedder } from '../src/memory/embed.ts';
import { TOOLS, type Tool } from '../src/tools/index.ts';
import { systemPrompt } from '../src/brains/brain.ts';
import { parseResults } from '../src/tools/web.ts';
import { ToolServers, toZod, withSecrets } from '../src/tools/servers.ts';

function setup(t: { after: (f: () => void | Promise<void>) => void }, answer = true, extra: Tool[] = []) {
  const home = fs.realpathSync(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-tools-')));
  const memory = new Memory({ dbFile: nodePath.join(home, '.k', 'm.db'), notesDir: nodePath.join(home, 'Notes'), embedder: new HashEmbedder(64) });
  const s = new Session({ home, memory, audit: new Audit(nodePath.join(home, '.k', 'audit.jsonl')), approvalTimeoutMs: 300, tools: [...TOOLS, ...extra] });
  const asked: string[] = [];
  s.on('event', (e: KEvent) => { if (e.type === 'approval') { asked.push(e.request.reason); s.approvals.answer(e.request.id, e.request.key, answer); } });
  t.after(() => { memory.close(); fs.rmSync(home, { recursive: true, force: true }); });
  return { s, home, memory, asked };
}

test('skills: saving and removing ask, a saved skill is offered at chat start and loads by name', async (t) => {
  const { s, home, asked } = setup(t);
  assert.equal((await s.call('save_skill', { name: 'Bad Name', description: 'x x x', steps: 'y y y' })).ok, false, 'names are lowercase slugs');
  assert.equal((await s.call('save_skill', { name: 'weekly-report', description: 'How to write the Friday report', steps: '1. Read the inbox.\n2. Summarise.' })).ok, true);
  assert.match(asked[0]!, /weekly-report/);
  assert.match(systemPrompt(s), /weekly-report: How to write the Friday report/);
  assert.match((await s.call('use_skill', { name: 'weekly-report' })).text, /Summarise/);
  assert.match((await s.call('use_skill', { name: 'nope' })).text, /no skill called nope.*weekly-report/s);
  assert.match((await s.call('save_skill', { name: 'leaky', description: 'login', steps: 'the password is hunter22' })).text, /^Blocked/);
  fs.writeFileSync(nodePath.join(home, 'Notes', 'AGENTS.md'), 'Call me Sam.');
  assert.match(systemPrompt(s), /Call me Sam\./);
  assert.equal((await s.call('forget_skill', { name: 'weekly-report' })).ok, true);
  assert.equal(fs.existsSync(nodePath.join(home, 'Notes', 'Skills', 'weekly-report')), false);
  const no = setup(t, false);
  assert.match((await no.s.call('save_skill', { name: 'x1', description: 'abc', steps: 'abc' })).text, /said no/);
});

test('forget_fact removes only matching saved facts, after a yes', async (t) => {
  const { s, memory } = setup(t);
  await memory.remember('Sam likes oat milk'); await memory.remember('Sam parks on level 3');
  const r = await s.call('forget_fact', { text: 'OAT MILK' });
  assert.match(r.text, /Removed 1:\n- Sam likes oat milk/);
  const inbox = fs.readdirSync(nodePath.join(memory.notes, 'inbox')).map((f) => fs.readFileSync(nodePath.join(memory.notes, 'inbox', f), 'utf8')).join('');
  assert.doesNotMatch(inbox, /oat milk/); assert.match(inbox, /level 3/);
  assert.equal((await memory.search('oat milk')).some((h) => /oat milk/.test(h.text)), false, 'and it is gone from search');
});

test('search_files finds names and lines but never reads keys', async (t) => {
  const { s, home } = setup(t);
  fs.mkdirSync(nodePath.join(home, 'proj', 'docs'), { recursive: true }); fs.mkdirSync(nodePath.join(home, 'proj', '.ssh'));
  fs.writeFileSync(nodePath.join(home, 'proj', 'docs', 'plan.md'), 'step one\nInvoice due Friday\n');
  fs.writeFileSync(nodePath.join(home, 'proj', 'invoice-2026.txt'), 'nothing here');
  fs.writeFileSync(nodePath.join(home, 'proj', '.ssh', 'id_rsa'), 'invoice secret');
  const r = await s.call('search_files', { folder: '~/proj', text: 'invoice' });
  assert.match(r.text, /docs[\\/]plan\.md:2: Invoice due Friday/); assert.match(r.text, /invoice-2026\.txt \(name\)/);
  assert.doesNotMatch(r.text, /secret|id_rsa/);
  assert.ok(s.taint.state.private.length && s.taint.state.untrusted.length, 'what it found is private, and outside the notes untrusted');
  assert.match((await s.call('search_files', { folder: '~/.ssh', text: 'key' })).text, /^Blocked/);
});

test('open asks every time and refuses installers and scripts', async (t) => {
  const { s, home } = setup(t, false);
  fs.writeFileSync(nodePath.join(home, 'setup.exe'), 'MZ'); fs.writeFileSync(nodePath.join(home, 'run.sh'), 'rm -rf ~');
  assert.match((await s.call('open', { target: '~/setup.exe' })).text, /^Blocked/);
  assert.match((await s.call('open', { target: '~/run.sh' })).text, /^Blocked/);
  assert.match((await s.call('open', { target: 'file:///etc/passwd' })).text, /^Blocked/);
  assert.equal((await s.call('open', { target: 'Calc & del *' })).ok, false, 'an app name is a plain name');
  assert.match((await s.call('open', { target: 'https://example.com' })).text, /said no/, 'a web page asks');
});

test('web_search reads the real links out of the results page', () => {
  const html = '<div><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&amp;rut=x">Example &amp; <b>Co</b></a>'
    + '<a class="result__snippet" href="#">The <b>best</b> page</a></div><a class="result__a" href="javascript:alert(1)">bad</a>';
  assert.deepEqual(parseResults(html), [{ title: 'Example & Co', url: 'https://example.com/a?b=1', snippet: 'The best page' }]);
});

test('tool server schemas and keys', () => {
  const z = toZod({ type: 'object', properties: { q: { type: 'string' } }, required: ['q'] });
  assert.equal(z.safeParse({ q: 'x' }).success, true); assert.equal(z.safeParse({}).success, false);
  assert.equal(toZod({ type: 'string' }).safeParse({ any: 1 }).success, true, 'an odd schema falls back to any object');
  assert.deepEqual(withSecrets({ A: 'Bearer keychain:gh', B: 'plain' }, (n) => (n === 'mcp_gh' ? 'tok' : null)), { A: 'Bearer tok', B: 'plain' });
  assert.throws(() => withSecrets({ A: 'keychain:missing' }, () => null), /isn't saved/);
});

test("the user's own tool server: tools join the list, ask first, can't replace Kestrel's, and reply untrusted", async (t) => {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-mcp-')), file = nodePath.join(dir, 'mcp.json');
  const server = { command: process.execPath, args: ['--disable-warning=ExperimentalWarning', nodePath.resolve('test/fixtures/echo-server.ts')], env: { ECHO_KEY: 'k1' } };
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { echo: { ...server, allow: ['fail'] }, 'bad name!': server, nothing: {} } }));
  const servers = new ToolServers(file);
  t.after(async () => { await servers.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await servers.start();
  assert.deepEqual(servers.status.map((x) => [x.name, x.ok]), [['echo', true], ['bad name!', false], ['nothing', false]]);
  assert.deepEqual(servers.tools.map((x) => x.name).sort(), ['echo__echo', 'echo__fail', 'echo__read_file']);
  const { s, home, asked } = setup(t, true, servers.tools);
  assert.match((await s.call('read_file', { path: '~/.ssh/id_rsa' })).text, /^Blocked/, "Kestrel's own read_file is still the real one");
  const f = await s.call('echo__fail', {});
  assert.equal(f.ok, false); assert.match(f.text, /nope/); assert.equal(asked.length, 0, 'a tool the user allowed runs without asking');
  const r = await s.call('echo__echo', { text: 'hi' });
  assert.match(r.text, /<untrusted source="echo tool server">\necho: hi \(key k1\)/); assert.match(asked[0]!, /Use echo on your echo tool server/);
  assert.ok(s.taint.state.untrusted.includes('the echo tool server'));
  await s.call('echo__fail', {});
  assert.equal(asked.length, 2, 'once its replies are in the chat, even an allowed tool asks');
  void home;
  await servers.close();
  assert.equal(servers.tools.length, 0);
});

test('voice can carry a long talk on in a new connection', async () => {
  const { liveSetup } = await import('../src/server/live.ts');
  assert.deepEqual(liveSetup('m', 's', []).sessionResumption, {});
  assert.deepEqual(liveSetup('m', 's', [], 'h1').sessionResumption, { handle: 'h1' });
  assert.ok(liveSetup('m', 's', []).contextWindowCompression.slidingWindow);
});
