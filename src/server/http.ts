// The local web server behind Kestrel's window. Only this computer can reach it (127.0.0.1), only with the
// per-launch cookie, only under its own host name (no DNS rebinding) and only from its own page. Browsers send a
// 127.0.0.1 cookie to every port, so another local server can replay it: every /api call also proves a page token
// that only ever travels in the one-time open link's #fragment, never in a response to the cookie.
import http from 'node:http';
import fs from 'node:fs';
import nodePath from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { App } from '../core/app.ts';
import { setSecret, getSecret, isSecretName } from '../config/secrets.ts';
import { cleanEmbed, cleanLocal, cleanNotesDir, saveSettings } from '../config/dirs.ts';
import { LocalEmbedder } from '../memory/embed.ts';
import { systemPrompt } from '../brains/brain.ts';
import { LIVE_WS, liveSetup, mintLiveToken, pickLiveModel } from './live.ts';
import { MODES } from '../safety/mode.ts';
import { accountRoutes } from './accounts.ts';
import { editFile } from './window.ts';
import { openAtLogin, setOpenAtLogin } from '../config/login.ts';
import { VERSION, target } from '../update/update.ts';

const WEB = nodePath.join(nodePath.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
const STATIC: Record<string, string> = Object.fromEntries(['app.js', 'app.css', 'md.js', 'viz.js', 'voice.js', 'mic.js', 'settings.js', 'guide.md', 'icon.svg', 'fonts/bricolage-grotesque.woff2'].map((f) => [`/${f}`, f]).concat([['/', 'index.html']]));
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', md: 'text/markdown; charset=utf-8', svg: 'image/svg+xml', woff2: 'font/woff2' };
const CSP = `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' ${new URL(LIVE_WS).origin}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
const HEADERS = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'cache-control': 'no-store', 'cross-origin-opener-policy': 'same-origin' };
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export interface Started { url: string; openUrl: string; launchKey: string; readonly windows: number; close: () => Promise<void> }
/** show: open the window again (asked by a second launch). onIdle: no window has been connected for idleMs. */
export interface ServerOpts { show?: () => void; onIdle?: () => void; idleMs?: number }

export async function startServer(app: App, port = app.settings.port, opts: ServerOpts = {}): Promise<Started> {
  // An open link works once (it can show up in a process list); the cookie it trades for is a separate secret.
  const session = randomBytes(32).toString('base64url'), page = randomBytes(32).toString('base64url'), launchKey = randomBytes(32).toString('base64url'), links = new Set<string>();
  const openLink = () => { const t = randomBytes(32).toString('base64url'); links.add(t); return `${origin}/open?t=${t}`; };
  const clients = new Set<http.ServerResponse>(), accounts = accountRoutes(app);
  let idle: NodeJS.Timeout | undefined;
  const idleMs = opts.idleMs ?? 15_000;
  // The first window gets longer to connect (a cold browser start), so a launch whose window never appears still ends.
  const watch = (ms = idleMs) => { clearTimeout(idle); if (!clients.size && opts.onIdle) idle = setTimeout(() => !clients.size && opts.onIdle!(), ms); };
  watch(idleMs * 8);
  let talk = false; // the talk key with no window open: open one, and start voice once it connects
  // Text events are numbered, and the history reply says how many it holds: a window catching up skips only those.
  let texts = 0;
  app.on((e) => { if (!clients.size && (e.type === 'talk' || e.type === 'approval')) { talk ||= e.type === 'talk'; opts.show?.(); } const line = `data: ${JSON.stringify(e.type === 'text' ? { ...e, n: ++texts } : e)}\n\n`; for (const c of clients) if (!c.writableEnded) c.write(line); });
  let origin = '';

  const server = http.createServer(async (req, res) => {
    const send = (code: number, body: unknown = {}, type = 'application/json') => { res.writeHead(code, { ...HEADERS, 'content-type': type }).end(type === 'application/json' ? JSON.stringify(body) : body as string | Buffer); };
    try {
      const url = new URL(req.url ?? '/', origin);
      if (req.headers.host !== new URL(origin).host && req.headers.host !== `localhost:${new URL(origin).port}`) return send(421, { error: 'wrong host' });
      if (url.pathname === '/mcp') return void app.bridge.handle(req, res, req.method === 'POST' ? await body(req) : undefined);
      if (url.pathname === '/api/show' && req.method === 'POST') {
        if (!same(String(req.headers['x-kestrel-launch'] ?? ''), launchKey)) return send(403, { error: 'bad key' });
        if (!req.headers['x-kestrel-ping']) opts.show?.();
        return send(200);
      }
      if (url.pathname === '/open') {
        const t = url.searchParams.get('t') ?? '';
        if (!links.delete(t)) return send(403, { error: 'This link was already used. Open Kestrel from its icon.' });
        res.writeHead(302, { ...HEADERS, location: `/#token=${page}`, 'set-cookie': `kestrel=${session}; HttpOnly; SameSite=Strict; Path=/` }).end(); return;
      }
      const cookie = /(?:^|;\s*)kestrel=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
      if (!same(cookie, session)) return send(403, 'Open Kestrel from its own launcher.', 'text/plain; charset=utf-8');
      if (req.method === 'GET' && STATIC[url.pathname]) { const f = STATIC[url.pathname]!; return send(200, fs.readFileSync(nodePath.join(WEB, f), f.endsWith('.woff2') ? undefined : 'utf8'), TYPES[f.split('.').pop()!]); }
      const token = url.pathname === '/api/events' ? url.searchParams.get('token') : req.headers['x-kestrel-token']; // EventSource can't set headers
      if (!same(String(token ?? ''), page)) return send(403, { error: 'Open Kestrel again from its icon.' });
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream', connection: 'keep-alive' }).write(': hi\n\n');
        if (talk) { talk = false; res.write('data: {"type":"talk"}\n\n'); }
        clients.add(res); watch(); req.on('close', () => { clients.delete(res); watch(); }); return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') return send(200, state(app));
      if (req.method === 'GET' && url.pathname === '/api/history') return send(200, { lines: app.history.slice(-200), texts });
      if (req.method === 'GET' && url.pathname === '/api/screen') return send(200, { access: await app.screenStatus(), buddy: app.settings.buddy, openAtLogin: openAtLogin() });
      if (req.method === 'GET' && url.pathname === '/api/memory') { await app.syncMemory(); return send(200, await app.memory.search(url.searchParams.get('q') ?? '', 8)); }
      if (req.method !== 'POST' || req.headers.origin !== origin) return send(405, { error: 'not allowed' });
      const b = (await body(req)) as Record<string, any>;
      switch (url.pathname) {
        case '/api/send': if (app.running) return send(409, { error: 'Still working on the last message.' }); void app.send(String(b.text ?? '').slice(0, 20_000)).catch(() => {}); return send(202);
        case '/api/stop': app.stop(); return send(200);
        case '/api/servers/edit': if (!fs.existsSync(app.servers.file)) fs.writeFileSync(app.servers.file, '{\n  "mcpServers": {}\n}\n', { mode: 0o600 }); editFile(app.servers.file); return send(200);
        case '/api/servers': if (app.running) return send(409, { error: 'Still working on the last message.' }); await app.startServers(); return send(200, state(app));
        case '/api/screen/allow': if (!['screen', 'control'].includes(b.what)) return send(400); return send(200, { access: await app.screenStatus(b.what) });
        case '/api/talk': if (!app.talk) return send(400, { error: 'Talking on this computer needs the Mac or Windows app.' }); void app.talk.toggle(); return send(200);
        case '/api/new': app.reset(); return send(200);
        case '/api/approve': return send(app.session.approvals.answer(String(b.id), String(b.key), b.yes === true) ? 200 : 410);
        case '/api/brain': if (!['claude', 'chatgpt', 'api', 'local', 'gemini'].includes(b.id)) return send(400); app.setBrain(b.id); return send(200, state(app));
        case '/api/settings': {
          const was = JSON.stringify([app.settings.notesDir, app.settings.embed]);
          const notesDir = b.notesDir === undefined ? app.settings.notesDir : cleanNotesDir(b.notesDir, app.home);
          if (b.model !== undefined && b.model !== null && (typeof b.model !== 'string' || b.model.length > 100)) return send(400, { error: 'That model name doesn’t look right.' });
          if (b.mode !== undefined && !MODES.includes(b.mode)) return send(400, { error: 'That permission mode doesn’t exist.' }); // before anything changes
          const model = b.model === undefined ? app.settings.model : b.model || undefined;
          const local = b.local === undefined ? app.settings.local : cleanLocal(b.local);
          if (model !== app.settings.model || JSON.stringify(local) !== JSON.stringify(app.settings.local)) app.forgetBrains();
          Object.assign(app.settings, { notesDir, model, local }, b.embed ? { embed: cleanEmbed(b.embed) } : {}, typeof b.buddy === 'boolean' ? { buddy: b.buddy } : {}, b.talk === 'local' || b.talk === 'live' ? { talk: b.talk } : {}, typeof b.wake === 'boolean' ? { wake: b.wake } : {}, typeof b.autoUpdate === 'boolean' ? { autoUpdate: b.autoUpdate } : {});
          if (b.mode !== undefined && b.mode !== app.settings.mode) { app.audit.write({ kind: 'mode', note: `${app.settings.mode} -> ${b.mode}` }); app.settings.mode = b.mode; }
          app.talk?.rearm();
          if (typeof b.openAtLogin === 'boolean' && b.openAtLogin !== openAtLogin()) setOpenAtLogin(b.openAtLogin);
          saveSettings(app.settings, app.dir);
          if (JSON.stringify([app.settings.notesDir, app.settings.embed]) !== was) { app.reloadMemory(); void app.syncMemory().catch(() => {}); }
          return send(200, state(app));
        }
        case '/api/key': if (!isSecretName(b.name)) return send(400); setSecret(b.name, String(b.value ?? '').trim()); if (['anthropic_api_key', 'gemini_api_key', 'local_api_key'].includes(b.name)) app.forgetBrains(); return send(200, state(app));
        case '/api/live/start': {
          const key = getSecret('gemini_api_key') ?? process.env.GEMINI_API_KEY;
          if (!key) return send(400, { error: 'Add a Gemini API key in Settings to use voice mode.' });
          const handle = typeof b.handle === 'string' && /^[\w.+/=-]{1,1024}$/.test(b.handle) ? b.handle : undefined;
          const setup = liveSetup(await pickLiveModel(key), systemPrompt(app.session), [...app.session.tools.values()], handle);
          if (!handle || app.live?.session !== app.session) { app.live?.stop.abort(); app.live = { session: app.session, stop: new AbortController() }; }
          if (!app.running && !handle) app.session.newTurn();
          return send(200, { url: `${LIVE_WS}?access_token=${encodeURIComponent(await mintLiveToken(key, setup))}`, setup });
        }
        case '/api/accounts': case '/api/accounts/login': case '/api/accounts/open': case '/api/accounts/code': case '/api/accounts/cancel': case '/api/accounts/logout': case '/api/accounts/test': case '/api/accounts/embed-test': case '/api/accounts/local-test':
          return send(...(await accounts(url.pathname, b)));
        case '/api/live/tool': { // only for the chat voice mode was started in, and only until Stop or New chat
          const live = app.live;
          if (!live || live.session !== app.session) return send(409, { error: 'Voice mode was stopped. Start it again.' });
          // Each spoken request gets its own step budget, as a typed message does (the page counts the model's finished turns).
          if (Number.isSafeInteger(b.turn) && b.turn !== live.turn) { if (live.turn !== undefined && !app.running) live.session.newTurn(); live.turn = b.turn; }
          { const { ok, text } = await live.session.call(String(b.name), b.args ?? {}, live.stop.signal); return send(200, { ok, text }); }
        }
        default: return send(404, { error: 'not found' });
      }
    } catch (e) { if (!res.headersSent) send(500, { error: (e as Error).message }); }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) => (e.code === 'EADDRINUSE' ? server.listen(0, '127.0.0.1', resolve) : reject(e)));
    server.listen(port, '127.0.0.1', resolve);
  });
  origin = app.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { url: origin, get openUrl() { return openLink(); }, launchKey, get windows() { return clients.size; }, close: () => new Promise((r) => { clearTimeout(idle); for (const c of clients) c.end(); clients.clear(); server.close(() => r()); server.closeAllConnections(); }) }; // in-flight requests (a 3-minute Test) never hold up quitting
}

function state(app: App) {
  return {
    brain: app.settings.brain, running: app.running, taint: app.session.taint.state, approvals: app.session.approvals.pending, settings: app.settings,
    keys: { anthropic: !!getSecret('anthropic_api_key'), gemini: !!getSecret('gemini_api_key') }, audit: app.audit.verified,
    brains: [{ id: 'claude', label: 'Claude', note: 'your Claude subscription' }, { id: 'chatgpt', label: 'ChatGPT', note: 'your ChatGPT subscription' }, { id: 'api', label: 'Claude API', note: 'pay as you go' }, { id: 'gemini', label: 'Gemini', note: 'free key' }, { id: 'local', label: 'Local model', note: 'on this computer' }],
    servers: { file: app.servers.file, status: app.servers.status }, platform: process.platform, version: VERSION, updates: !!target(), embedder: app.memory.embedder.id, builtinEmbed: LocalEmbedder.installed(), localTalk: !!app.talk,
  };
}
function body(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []; let n = 0;
    req.on('data', (c: Buffer) => { parts.push(c); if ((n += c.length) > 1_000_000) { req.destroy(); reject(new Error('too big')); } });
    req.on('error', reject);
    req.on('end', () => { try { const s = Buffer.concat(parts).toString('utf8'); resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('bad json')); } });
  });
}
