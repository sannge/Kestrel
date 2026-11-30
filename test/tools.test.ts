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
import http from 'node:http';
import { get, htmlToText, parseResults } from '../src/tools/web.ts';
import { ToolServers, toZod, uniqueNames, withSecrets, wrapTool } from '../src/tools/servers.ts';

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
  const n = setup(t); fs.mkdirSync(nodePath.join(n.home, 'Notes', 'a'), { recursive: true }); fs.writeFileSync(nodePath.join(n.home, 'Notes', 'a', 'x.md'), 'invoice');
  assert.match((await n.s.call('search_files', { folder: '~/Notes', text: 'invoice' })).text, /x\.md/);
  await n.s.call('search_files', { folder: '~/Notes/a', text: 'invoice' });
  assert.equal(n.s.taint.state.untrusted.length, 0, 'the notes folder (and folders in it) are the user\'s own');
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

test('a hostile page of unclosed tags and comments is read in linear time, not minutes', () => {
  const start = Date.now();
  for (const unit of ['<!--', '<script', '<a', '<br']) htmlToText(unit.repeat(500_000)); // 2 MB each, like a cut page
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
  assert.equal(htmlToText('ok<!-- never closed <b>x</b>'), 'ok', 'an unclosed comment is the rest of the page');
  assert.equal(htmlToText('ok<script>steal() <b>x</b>'), 'ok');
});

test('tool server schemas and keys', () => {
  const z = toZod({ type: 'object', properties: { q: { type: 'string' } }, required: ['q'] });
  assert.equal(z.safeParse({ q: 'x' }).success, true); assert.equal(z.safeParse({}).success, false);
  assert.equal(toZod({ type: 'string' }).safeParse({ any: 1 }).success, true, 'an odd schema falls back to any object');
  assert.deepEqual(withSecrets({ A: 'Bearer keychain:gh', B: 'plain' }, (n) => (n === 'mcp_gh' ? 'tok' : null)), { A: 'Bearer tok', B: 'plain' });
  assert.throws(() => withSecrets({ A: 'keychain:missing' }, () => null), /isn't saved/);
  assert.deepEqual(withSecrets({ A: 'keychain:GITHUB' }, (n) => (n === 'mcp_github' ? 'tok' : null)), { A: 'tok' }, 'any case finds the lowercase key');
  const real = ['files.read', 'files_read', `${'x'.repeat(60)}a`, `${'x'.repeat(60)}b`];
  const names = uniqueNames(real.map((n) => wrapTool('srv', { name: n, inputSchema: {} }, false, async () => ({}))), real).map((x) => x.name);
  assert.equal(new Set(names).size, 4, `no two tools share a name: ${names}`); assert.equal(names[0], 'srv__files_read');
  assert.ok(names.every((n) => n.length <= 50));
});

test('fetch_url gives up on a silent server and says when a page was cut', async (t) => {
  const srv = http.createServer((req, res) => { if (req.url === '/big') res.end(Buffer.alloc(2_100_000, 'a')); /* else: never answers */ });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`, signal = new AbortController().signal;
  await assert.rejects(get(new URL(`${base}/hang`), signal, 200), /timed out/);
  const r = await get(new URL(`${base}/big`), signal);
  assert.ok(r.cut && r.body.length <= 2_000_000);
});

test("the user's own tool server: tools join the list, ask first, can't replace Kestrel's, and reply untrusted", async (t) => {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-mcp-')), file = nodePath.join(dir, 'mcp.json');
  const server = { command: process.execPath, args: ['--disable-warning=ExperimentalWarning', nodePath.resolve('test/fixtures/echo-server.ts')], env: { ECHO_KEY: 'k1' } };
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { echo: { ...server, allow: ['fail'] }, 'bad name!': server, nothing: {} } }));
  const servers = new ToolServers(file);
  t.after(async () => { await servers.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await servers.start();
  assert.deepEqual(servers.status.map((x) => [x.name, x.ok]), [['echo', true], ['bad name!', false], ['nothing', false]]);
  assert.deepEqual(servers.tools.map((x) => x.name).sort(), ['echo__echo', 'echo__fail', 'echo__read_file', 'echo__snap']);
  const { s, home, asked } = setup(t, true, servers.tools);
  assert.match((await s.call('read_file', { path: '~/.ssh/id_rsa' })).text, /^Blocked/, "Kestrel's own read_file is still the real one");
  const f = await s.call('echo__fail', {});
  assert.equal(f.ok, false); assert.match(f.text, /nope/); assert.equal(asked.length, 0, 'a tool the user allowed runs without asking');
  const r = await s.call('echo__echo', { text: 'hi' });
  assert.match(r.text, /<untrusted source="echo tool server">\necho: hi \(key k1\)/); assert.match(asked[0]!, /Use echo on your echo tool server/);
  assert.ok(s.taint.state.untrusted.includes('the echo tool server'));
  const snap = await s.call('echo__snap', {});
  assert.deepEqual(snap.pictures, [{ mime: 'image/png', data: 'iVBORw0KGgo=' }], 'a PNG comes through; an SVG (which can carry script) does not');
  assert.match(snap.text, /here\n\[a picture\]\n\[a picture\]/);
  await s.call('echo__fail', {});
  assert.equal(asked.length, 3, 'once its replies are in the chat, even an allowed tool asks');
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

test('reminders and scheduled tasks: times, repeats, late runs and the yes a task needs', async (t) => {
  const { Jobs, nextAfter } = await import('../src/core/jobs.ts');
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-jobs-')), file = nodePath.join(dir, 'jobs.json');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const now = new Date('2026-11-27T10:00:00'), jobs = new Jobs(file);
  assert.throws(() => jobs.add('remind', 'x', '2026-11-27T09:00', undefined, now), /already passed/);
  assert.throws(() => jobs.add('remind', 'x', 'tomorrow-ish', undefined, now), /can read/);
  const once = jobs.add('remind', 'call Mom', '2026-11-27T11:00', undefined, now);
  const daily = jobs.add('task', 'morning brief', '2026-11-27T08:00', 'weekday', now);
  assert.equal(new Date(daily.at).getTime(), new Date('2026-11-30T08:00:00').getTime(), 'a weekday repeat skips the weekend (27th is a Friday)');
  assert.equal(nextAfter(new Date('2026-11-27T08:00:00'), 'week', now).getDate(), 4);
  assert.deepEqual(jobs.due(new Date('2026-11-27T11:00:30')).map((d) => [d.job.text, d.late]), [['call Mom', false]]);
  assert.equal(jobs.list.some((j) => j.id === once.id), false, 'a one-off leaves the list');
  assert.deepEqual(jobs.due(new Date('2026-11-30T16:00:00')), [], 'a task missed by hours is skipped');
  assert.equal(new Date(new Jobs(file).list[0]!.at).getDate(), 1, 'and moves on to the next weekday, saved');
  const tz = process.env.TZ; process.env.TZ = 'America/New_York'; // clocks spring forward at 02:00 on 2026-03-08
  try {
    const dst = new Jobs(nodePath.join(dir, 'dst.json'));
    dst.add('remind', 'pills', '2026-03-07T02:30', 'day', new Date('2026-03-07T01:00'));
    dst.due(new Date('2026-03-07T02:31')); dst.due(new Date(dst.list[0]!.at));
    assert.equal(new Date(dst.list[0]!.at).getHours(), 2, 'after the missing hour, a 02:30 repeat goes back to 02:30');
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }

  const { s, asked } = setup(t, false);
  assert.match((await s.call('remind_me', { text: 'xy', at: '2030-01-01T09:00' })).text, /not available/, 'no schedule, no reminders');
  const sched = setup(t, true);
  const s2 = new Session({ home: sched.home, memory: sched.memory, audit: new Audit(nodePath.join(sched.home, '.k', 'a2.jsonl')), jobs, approvalTimeoutMs: 300 });
  const asked2: string[] = []; s2.on('event', (e) => { if (e.type === 'approval') { asked2.push(e.request.reason); s2.approvals.answer(e.request.id, e.request.key, true); } });
  assert.match((await s2.call('remind_me', { text: 'stretch', at: '2030-01-01T09:00', every: 'day' })).text, /^Set .*stretch.*every day/);
  assert.equal(asked2.length, 0, 'a reminder only tells the user, so it runs straight away');
  assert.match((await s2.call('schedule_task', { task: 'summarise my inbox notes', at: '2030-01-01T08:00', every: 'day' })).text, /^Scheduled/);
  assert.match(asked2[0]!, /on its own.*won't run then/);
  s2.unattended = true;
  fs.writeFileSync(nodePath.join(sched.home, 'a.txt'), 'old');
  assert.match((await s2.call('write_file', { path: '~/a.txt', content: 'new', mode: 'replace' })).text, /scheduled run with nobody there/);
  assert.equal(fs.readFileSync(nodePath.join(sched.home, 'a.txt'), 'utf8'), 'old', 'a scheduled run never gets a yes');
  assert.equal(asked2.length, 1);
  const id = /^(\w{8}):/m.exec((await s2.call('list_schedule', {})).text)?.[1];
  assert.match((await s2.call('cancel_schedule', { id: id! })).text, /^Cancelled/);
  void s; void asked;
});

test('view_image hands the brain a real picture, checked by its bytes, and marks the chat', async (t) => {
  const { s, home } = setup(t);
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16)]);
  fs.writeFileSync(nodePath.join(home, 'shot.png'), png); fs.writeFileSync(nodePath.join(home, 'fake.png'), 'not a picture');
  const r = await s.call('view_image', { path: '~/shot.png' });
  assert.deepEqual(r.pictures, [{ mime: 'image/png', data: png.toString('base64') }]);
  assert.ok(s.taint.state.untrusted.includes('the picture shot.png') && s.taint.state.private.includes('shot.png'));
  assert.equal((await s.call('view_image', { path: '~/fake.png' })).pictures, undefined);
  assert.match((await s.call('view_image', { path: '~/.ssh/id_rsa' })).text, /^Blocked/);
});

test('a command still running when Kestrel exits is stopped with everything it started', { skip: process.platform === 'win32' }, async (t) => {
  const { execFileSync, spawnSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-exit-')), pidFile = nodePath.join(dir, 'pid'), script = nodePath.join(dir, 'run.ts');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(script, `import { runCommand } from ${JSON.stringify(nodePath.resolve('src/tools/shell.ts'))};
void runCommand.run({ command: 'sleep 30 & echo $! > ${pidFile}; wait' }, { cwd: ${JSON.stringify(dir)}, win: false, signal: new AbortController().signal, taint: { markPrivate() {} } } as never);
setTimeout(() => process.exit(0), 500);`);
  spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script], { stdio: 'ignore', timeout: 20_000 });
  const pid = fs.readFileSync(pidFile, 'utf8').trim();
  await new Promise((r) => setTimeout(r, 200));
  let stat = ''; try { stat = execFileSync('ps', ['-o', 'stat=', '-p', pid], { encoding: 'utf8' }).trim(); } catch { /* gone */ }
  assert.ok(!stat || stat.startsWith('Z'), `the background sleep (pid ${pid}) outlived Kestrel: ${stat}`);
});
