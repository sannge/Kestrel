// End-to-end connection checks with the user's own logins, used by Settings' Test buttons and `npm run check:live`.
// A brain passes only if it signs in, calls Kestrel's read_file on a throwaway file and answers with the word in it.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import nodePath from 'node:path';
import { Session, type KEvent } from './session.ts';
import { Memory } from '../memory/store.ts';
import { Audit } from '../audit/log.ts';
import { ClaudeBrain } from '../brains/claude.ts';
import { CodexBrain } from '../brains/codex.ts';
import { McpBridge } from '../brains/mcp.ts';
import { getSecret } from '../config/secrets.ts';
import { liveSetup, LIVE_WS, mintLiveToken, pickLiveModel } from '../server/live.ts';
import { TOOLS } from '../tools/index.ts';

export type CheckId = 'claude' | 'chatgpt' | 'gemini';
export interface CheckResult { id: CheckId; ok: boolean | null; text: string }

/** The test's own MCP endpoint for Codex: like http.ts, a capped body, and bad JSON is a 400, never a crash. */
export function bridgeServer(bridge: McpBridge): http.Server {
  return http.createServer((req, res) => {
    const parts: Buffer[] = []; let n = 0;
    // Too big: answer 413 and read the rest away, closing after. Destroying the socket mid-body can reach the client as a
    // reset before it sees the 413 (and break a kept-alive connection it reuses).
    req.on('data', (c: Buffer) => { if (res.headersSent) return; parts.push(c); if ((n += c.length) > 1_000_000) { parts.length = 0; res.writeHead(413, { connection: 'close' }).end(); req.resume(); } });
    req.on('end', () => {
      if (res.headersSent) return;
      let msg: unknown;
      try { const b = Buffer.concat(parts).toString('utf8'); msg = b ? JSON.parse(b) : undefined; } catch { return void res.writeHead(400).end(); }
      void bridge.handle(req, res, msg).catch(() => { if (!res.headersSent) res.writeHead(500).end(); });
    });
  });
}

async function brainCheck(id: 'claude' | 'chatgpt'): Promise<CheckResult> {
  const home = fs.realpathSync(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-check-')));
  const word = `falcon-${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(nodePath.join(home, 'check.txt'), word);
  const memory = new Memory({ dbFile: nodePath.join(home, '.k', 'm.db'), notesDir: nodePath.join(home, 'Notes') });
  const bridge = new McpBridge();
  const srv = bridgeServer(bridge);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp`;
  const s = new Session({ home, memory, audit: new Audit(nodePath.join(home, '.k', 'audit.jsonl')) }), events: KEvent[] = [];
  s.on('event', (e) => events.push(e));
  const start = Date.now();
  try {
    const brain = id === 'claude' ? new ClaudeBrain() : new CodexBrain({ bridge, url: () => url });
    await brain.turn('Use the read_file tool on ~/check.txt, then reply with exactly the word inside it and nothing else.', s, AbortSignal.timeout(180_000));
    const text = events.filter((e) => e.type === 'text').map((e: any) => e.text).join('');
    const used = events.some((e) => e.type === 'tool' && e.name === 'read_file');
    const ok = used && text.includes(word);
    return { id, ok, text: ok ? `Connected. It used Kestrel's tools and answered in ${((Date.now() - start) / 1000).toFixed(1)}s.` : `${used ? 'It used the tool' : 'It never used the tool'} and said: ${text.slice(0, 120) || (events.find((e) => e.type === 'status') as any)?.text || '(nothing)'}` };
  } catch (e) { return { id, ok: false, text: (e as Error).message.slice(0, 300) }; }
  finally { srv.close(); memory.close(); fs.rmSync(home, { recursive: true, force: true }); }
}

async function geminiCheck(): Promise<CheckResult> {
  const key = getSecret('gemini_api_key') ?? process.env.GEMINI_API_KEY;
  if (!key) return { id: 'gemini', ok: null, text: 'No Gemini key yet. Add it in Settings.' };
  let ws: WebSocket | undefined;
  try {
    const model = await pickLiveModel(key), setup = liveSetup(model, 'You are a test.', TOOLS);
    ws = new WebSocket(`${LIVE_WS}?access_token=${encodeURIComponent(await mintLiveToken(key, setup))}`);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('No answer from Gemini Live in 20s.')), 20_000);
      ws!.onopen = () => ws!.send(JSON.stringify({ setup }));
      // A bad frame rejects the test; thrown inside an async handler it would be an unhandled rejection and crash Kestrel.
      ws!.onmessage = async (m) => { try { const d = JSON.parse(typeof m.data === 'string' ? m.data : await (m.data as Blob).text()); if (d.setupComplete) { clearTimeout(t); resolve(); } } catch (e) { clearTimeout(t); reject(e as Error); } };
      ws!.onclose = (e) => { clearTimeout(t); reject(new Error(`Gemini closed the session: ${e.code} ${e.reason}`)); };
    });
    return { id: 'gemini', ok: true, text: `Connected. Voice session opened (${model.replace('models/', '')}).` };
  } catch (e) { return { id: 'gemini', ok: false, text: (e as Error).message.slice(0, 300) }; }
  finally { if (ws) { ws.onclose = null; ws.close(); } } // also on the 20s timeout, so the socket never lingers
}

export const runCheck = (id: CheckId): Promise<CheckResult> => (id === 'gemini' ? geminiCheck() : brainCheck(id));
