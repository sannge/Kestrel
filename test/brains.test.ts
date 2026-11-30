// Brains are swappable; the door is not. These check that every brain can only reach the computer through Session.call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import nodePath from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Session, type KEvent } from '../src/core/session.ts';
import { Memory } from '../src/memory/store.ts';
import { HashEmbedder } from '../src/memory/embed.ts';
import { Audit } from '../src/audit/log.ts';
import { ApiBrain } from '../src/brains/api.ts';
import { GEMINI_URL, LocalBrain } from '../src/brains/local.ts';
import { localTest } from '../src/server/accounts.ts';
import { onlyKestrel, subscriptionEnv } from '../src/brains/claude.ts';
import { CodexBrain, codexArgs, otherMcpServers } from '../src/brains/codex.ts';
import { startLogin } from '../src/brains/accounts.ts';
import { McpBridge } from '../src/brains/mcp.ts';

function session(t: { after: (f: () => void) => void }) {
  const home = fs.realpathSync(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-brain-')));
  const memory = new Memory({ dbFile: nodePath.join(home, '.k', 'm.db'), notesDir: nodePath.join(home, 'Notes'), embedder: new HashEmbedder(64) });
  const s = new Session({ home, memory, audit: new Audit(nodePath.join(home, '.k', 'a.jsonl')) }), events: KEvent[] = [];
  s.on('event', (e) => events.push(e));
  t.after(() => { memory.close(); fs.rmSync(home, { recursive: true, force: true }); });
  return { s, home, events };
}

test('API brain: tool steps go through the session, and a cut-off tool input is never run', async (t) => {
  const { s, events } = session(t);
  const replies: any[] = [
    { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 'u1', name: 'read_file', input: { path: '~/.ssh/id_rsa' } }] },
    { stop_reason: 'max_tokens', content: [{ type: 'tool_use', id: 'u2', name: 'write_file', input: { path: '~/x.txt' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] },
  ];
  const sent: any[] = [];
  const client: any = { beta: { messages: { stream: (req: any) => { sent.push(structuredClone(req)); const r = replies.shift(); return { on: (_: string, f: (t: string) => void) => r.content.filter((b: any) => b.type === 'text').forEach((b: any) => f(b.text)), finalMessage: async () => r }; } } } };
  await new ApiBrain({ client }).turn('show my ssh key', s, new AbortController().signal);
  assert.equal(sent.length, 3);
  assert.equal(sent[0].model, 'claude-opus-5-5');
  assert.deepEqual(sent[0].thinking, { type: 'adaptive' });
  assert.ok(sent[0].tools.every((x: any) => x.eager_input_streaming === true && x.input_schema.type === 'object'));
  assert.deepEqual([sent[0].betas, sent[0].context_management], [['compact-2026-01-12'], { edits: [{ type: 'compact_20260112' }] }], 'long chats fold server-side');
  const r1 = sent[1].messages.at(-1).content[0], r2 = sent[2].messages.at(-1).content[0];
  assert.match(r1.content, /^Blocked/); assert.equal(r1.is_error, true);
  assert.match(r2.content, /cut off/);
  assert.equal(events.filter((e) => e.type === 'tool').length, 1, 'the cut-off call never reached the door');
  assert.equal(events.filter((e) => e.type === 'text').map((e: any) => e.text).join(' '), 'Looking. Done.');
});

test('Local brain: streamed tool calls go through the session, and a dead server is a clear error, not a cloud fallback', async (t) => {
  const { s, events } = session(t);
  const sse = (...d: object[]) => new Response(d.map((x) => `data: ${JSON.stringify({ choices: [{ delta: x }] })}\n\n`).join('') + 'data: [DONE]\n\n');
  const replies = [
    sse({ content: 'Looking.' }, { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_file', arguments: '{"path":' } }] }, { tool_calls: [{ index: 0, function: { arguments: '"~/.ssh/id_rsa"}' } }] }),
    sse({ content: 'Done.' }),
  ], sent: any[] = [];
  const fetcher = (async (url: string, init: RequestInit) => { sent.push([url, JSON.parse(String(init.body))]); return replies.shift()!; }) as typeof fetch;
  await new LocalBrain({ url: 'http://127.0.0.1:11434/v1/', model: 'qwen3', fetcher }).turn('show my ssh key', s, new AbortController().signal);
  assert.equal(sent[0][0], 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(sent[0][1].model, 'qwen3'); assert.equal(sent[0][1].messages[0].role, 'system');
  assert.ok(sent[0][1].tools.some((x: any) => x.function.name === 'read_file' && x.function.parameters.type === 'object'));
  const answer = sent[1][1].messages.at(-1);
  assert.deepEqual([answer.role, answer.tool_call_id], ['tool', 'c1']); assert.match(answer.content, /^Blocked/);
  assert.equal(events.filter((e) => e.type === 'text').map((e: any) => e.text).join(' '), 'Looking. Done.');
  const dead = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
  await assert.rejects(new LocalBrain({ url: 'http://127.0.0.1:1/v1', model: 'm', fetcher: dead }).turn('hi', s, new AbortController().signal), /didn't answer at http:\/\/127\.0\.0\.1:1\/v1.*Ollama/);
  const gem = new LocalBrain({ url: GEMINI_URL, model: 'gemini-flash-latest', gemini: true, fetcher: dead });
  assert.equal(gem.id, 'gemini'); await assert.rejects(gem.turn('hi', s, new AbortController().signal), /Save a Gemini key/);
  const models = (async () => Response.json({ data: [{ id: 'qwen3:latest' }, { id: 'llava' }] })) as typeof fetch;
  assert.equal((await localTest({ local: { url: 'http://h/v1', model: 'qwen3' } }, models)).ok, true);
  assert.match((await localTest({ local: { url: 'http://h/v1', model: 'gemma' } }, models)).text, /No model named gemma.*llava/);
  assert.equal((await localTest({ local: { url: 'file:///etc', model: 'x' } }, models)).ok, false);
});

test('Claude subscription brain: only Kestrel tools, and never an API key', async () => {
  assert.equal((await onlyKestrel('mcp__kestrel__read_file', {}, {} as any))?.behavior, 'allow');
  for (const n of ['Bash', 'Read', 'WebFetch', 'mcp__other__x']) assert.equal((await onlyKestrel(n, {}, {} as any))?.behavior, 'deny', n);
  assert.deepEqual(Object.keys(subscriptionEnv({ PATH: '/b', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_USE_BEDROCK: '1', HOME: '/h' })), ['PATH', 'HOME']);
});

test('ChatGPT brain: Codex starts with its own tools off, read-only, and other MCP servers disabled', (t) => {
  const args = codexArgs('http://127.0.0.1:4100/mcp', 'th_1', ['github']);
  for (const want of ['features.shell_tool=false', 'features.unified_exec=false', 'web_search=disabled', 'mcp_servers.github.enabled=false', 'mcp_servers.kestrel.url=http://127.0.0.1:4100/mcp']) assert.ok(args.includes(want), want);
  assert.deepEqual(args.slice(-2), ['resume', 'th_1']);
  assert.ok(args.includes('read-only'));
  assert.ok(args.every((a) => !/[\s"'&|<>^%]/.test(a)), 'nothing cmd.exe could reinterpret');
  const home = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-codex-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(nodePath.join(home, '.codex'));
  fs.writeFileSync(nodePath.join(home, '.codex', 'config.toml'), 'model = "x"\n[mcp_servers.github]\ncommand = "gh"\n[mcp_servers.kestrel]\n[mcp_servers.github.env]\n');
  assert.deepEqual(otherMcpServers(home, {}), ['github']);
});

test('ChatGPT brain: a Codex that quits before reading the prompt fails the turn, never the whole app (EPIPE)', async (t) => {
  // The stub "codex" is Node itself: Codex's first argument, exec, is then a script (in the turn's folder) that quits
  // without reading stdin. Windows can spawn that too, unlike a shell script.
  const { s, home } = session(t), was = process.env.KESTREL_CODEX;
  fs.writeFileSync(nodePath.join(home, 'exec'), 'console.error("not signed in: run codex login"); process.exit(3);\n');
  process.env.KESTREL_CODEX = process.execPath; t.after(() => { if (was === undefined) delete process.env.KESTREL_CODEX; else process.env.KESTREL_CODEX = was; });
  const brain = new CodexBrain({ bridge: new McpBridge(), url: () => 'http://127.0.0.1:1/mcp' });
  await assert.rejects(brain.turn('x'.repeat(2_000_000), s, new AbortController().signal), /Codex exited with 3\. Sign in to ChatGPT/);
  const events: { state: string }[] = [], login = startLogin('chatgpt', (e) => events.push(e));
  await new Promise((r) => setTimeout(r, 300)); login.code('x'.repeat(2_000_000)); // typed after it quit
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(events.at(-1)?.state, 'failed');
});

test('MCP bridge: wrong token or no running turn gets nothing; the right token reaches the same door', async (t) => {
  const { s, events } = session(t), bridge = new McpBridge();
  const server = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => void bridge.handle(req, res, b ? JSON.parse(b) : undefined)); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const url = new URL(`http://127.0.0.1:${(server.address() as any).port}/mcp`);
  const connect = async (token: string) => { const c = new Client({ name: 't', version: '1' }); await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${token}` } } })); return c; };
  await assert.rejects(connect(bridge.token), 'no turn running');
  await bridge.during(s, new AbortController().signal, async () => {
    await assert.rejects(connect('wrong'));
    const c = await connect(bridge.token);
    assert.ok((await c.listTools()).tools.some((x) => x.name === 'run_command'));
    const r: any = await c.callTool({ name: 'read_file', arguments: { path: '~/.ssh/id_rsa' } });
    assert.equal(r.isError, true); assert.match(r.content[0].text, /^Blocked/);
    await c.close();
  });
  assert.ok(events.some((e) => e.type === 'tool' && e.level === 'block'));
});

test('API brain: a picture from a tool goes to Claude as an image, and is left out of the saved chat', async (t) => {
  const { s, home } = session(t);
  fs.writeFileSync(nodePath.join(home, 'a.png'), Buffer.from('89504e470d0a1a0a00', 'hex'));
  const replies: any[] = [{ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'view_image', input: { path: '~/a.png' } }] }, { stop_reason: 'end_turn', content: [{ type: 'text', text: 'A dot.' }] }];
  const sent: any[] = [];
  const client: any = { beta: { messages: { stream: (req: any) => { sent.push(structuredClone(req)); const r = replies.shift(); return { on: () => {}, finalMessage: async () => r }; } } } };
  const brain = new ApiBrain({ client });
  await brain.turn('what is in a.png', s, new AbortController().signal);
  const result = sent[1].messages.at(-1).content[0];
  assert.deepEqual(result.content[1], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoA' } });
  assert.doesNotMatch(JSON.stringify(brain.save()), /iVBORw0KGgoA/);
  assert.match(JSON.stringify(brain.save()), /not kept after a restart/);
});

test('a tool step that throws (the audit log can\'t be written) still gets an answer, so the next message is accepted', async (t) => {
  const { s: ok } = session(t), audit = { write() { throw new Error('disk full'); } };
  const s = new Session({ home: ok.home, memory: { notes: ok.notes } as never, audit: audit as never });
  const use = { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u1', name: 'list_files', input: { path: '~' } }, { type: 'tool_use', id: 'u2', name: 'list_files', input: { path: '~/x' } }] };
  const client: any = { beta: { messages: { stream: () => ({ on: () => {}, finalMessage: async () => use }) } } };
  const api = new ApiBrain({ client });
  await assert.rejects(api.turn('look', s, new AbortController().signal), /disk full/);
  assert.deepEqual((api.save().at(-1) as any).content.map((b: any) => [b.tool_use_id, b.is_error]), [['u1', true], ['u2', true]]);
  const sse = new Response(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'list_files', arguments: '{"path":"~"}' } }, { index: 1, id: 'c2', function: { name: 'list_files', arguments: '{}' } }] } }] })}\n\ndata: [DONE]\n\n`);
  const local = new LocalBrain({ url: 'http://127.0.0.1:1/v1', model: 'm', fetcher: (async () => sse) as typeof fetch });
  await assert.rejects(local.turn('look', s, new AbortController().signal), /disk full/);
  assert.deepEqual((local.save() as any[]).slice(-2).map((m) => [m.role, m.tool_call_id]), [['tool', 'c1'], ['tool', 'c2']]);
});
