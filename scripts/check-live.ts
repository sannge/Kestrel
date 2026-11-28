// Live check on your own computer, with your own logins. Prints PASS / FAIL / SKIP per brain; never prints a key.
//   npm run check:live            (all)      npm run check:live -- claude chatgpt gemini
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import nodePath from 'node:path';
import { Session, type KEvent } from '../src/core/session.ts';
import { Memory } from '../src/memory/store.ts';
import { Audit } from '../src/audit/log.ts';
import { ClaudeBrain } from '../src/brains/claude.ts';
import { CodexBrain } from '../src/brains/codex.ts';
import { McpBridge } from '../src/brains/mcp.ts';
import { getSecret } from '../src/config/secrets.ts';
import { liveSetup, LIVE_WS, mintLiveToken, pickLiveModel } from '../src/server/live.ts';
import type { Brain } from '../src/brains/brain.ts';
import { TOOLS } from '../src/tools/index.ts';

const want = process.argv.slice(2).length ? process.argv.slice(2) : ['claude', 'chatgpt', 'gemini'];
const home = fs.realpathSync(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-live-')));
const word = `falcon-${Math.random().toString(36).slice(2, 8)}`;
fs.writeFileSync(nodePath.join(home, 'check.txt'), word);
const memory = new Memory({ dbFile: nodePath.join(home, '.k', 'm.db'), notesDir: nodePath.join(home, 'Notes') });
const report = (name: string, ok: boolean | null, why: string) => console.log(`${ok === null ? 'SKIP' : ok ? 'PASS' : 'FAIL'}  ${name.padEnd(8)} ${why}`);
let failed = 0;

async function brainCheck(name: string, make: (bridgeUrl: string, bridge: McpBridge) => Brain) {
  const bridge = new McpBridge();
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => void bridge.handle(req, res, b ? JSON.parse(b) : undefined)); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const s = new Session({ home, memory, audit: new Audit(nodePath.join(home, '.k', `${name}.jsonl`)) }), events: KEvent[] = [];
  s.on('event', (e) => events.push(e));
  const start = Date.now();
  try {
    await make(`http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp`, bridge).turn('Use the read_file tool on ~/check.txt, then reply with exactly the word inside it and nothing else.', s, AbortSignal.timeout(180_000));
    const text = events.filter((e) => e.type === 'text').map((e: any) => e.text).join('');
    const used = events.some((e) => e.type === 'tool' && e.name === 'read_file');
    const ok = used && text.includes(word);
    if (!ok) failed++;
    report(name, ok, ok ? `signed in, used Kestrel's read_file, answered in ${((Date.now() - start) / 1000).toFixed(1)}s` : `${used ? 'used the tool' : 'never used the tool'}; said: ${text.slice(0, 120) || (events.find((e) => e.type === 'status') as any)?.text || '(nothing)'}`);
  } catch (e) { failed++; report(name, false, (e as Error).message.slice(0, 300)); }
  finally { srv.close(); }
}

if (want.includes('claude')) await brainCheck('claude', () => new ClaudeBrain());
if (want.includes('chatgpt')) await brainCheck('chatgpt', (url, bridge) => new CodexBrain({ bridge, url: () => url }));
if (want.includes('gemini')) {
  const key = getSecret('gemini_api_key') ?? process.env.GEMINI_API_KEY;
  if (!key) report('gemini', null, 'no key yet: run  npm start -- key gemini');
  else try {
    const model = await pickLiveModel(key), setup = liveSetup(model, 'You are a test.', TOOLS);
    const ws = new WebSocket(`${LIVE_WS}?access_token=${encodeURIComponent(await mintLiveToken(key, setup))}`);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no answer from Gemini Live in 20s')), 20_000);
      ws.onopen = () => ws.send(JSON.stringify({ setup }));
      ws.onmessage = async (m) => { const d = JSON.parse(typeof m.data === 'string' ? m.data : await (m.data as Blob).text()); if (d.setupComplete) { clearTimeout(t); resolve(); } };
      ws.onclose = (e) => reject(new Error(`closed: ${e.code} ${e.reason}`));
    });
    ws.close();
    report('gemini', true, `voice session opened with a one-use token (${model.replace('models/', '')})`);
  } catch (e) { failed++; report('gemini', false, (e as Error).message.slice(0, 300)); }
}
memory.close(); fs.rmSync(home, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
