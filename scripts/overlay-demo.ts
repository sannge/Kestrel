// Records Kestrel's on-screen marks for the README, on a real Mac (CI's macOS runner): the buddy following the
// pointer, then the helper circling, underlining, boxing and pointing at parts of a page in Chrome. The marks are
// kept out of screen pictures, so this alone starts the helper with KESTREL_DEMO_CAPTURE=1 (Kestrel strips it).
// Frames go to $OUT (default docs/screenshots/overlay-frames) as JPEGs; the GIF is put together from them.
//   sh native/mac/build.sh && node scripts/overlay-demo.ts
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import readline from 'node:readline';

const out = process.env.OUT ?? 'docs/screenshots/overlay-frames', tmp = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-demo-'));
fs.mkdirSync(out, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The page: an invoice email, waiting to be sent.
fs.writeFileSync(nodePath.join(tmp, 'mail.html'), `<!doctype html><meta charset="utf-8"><title>Mail</title>
<style>body{margin:0;background:#eef1f5;font:16px/1.5 -apple-system,system-ui,sans-serif;color:#1d2433}
.card{max-width:720px;margin:70px auto;background:#fff;border-radius:14px;padding:32px 40px;box-shadow:0 2px 14px #0001}
h1{font-size:22px;margin:0 0 4px}.muted{color:#6a7385}table{width:100%;border-collapse:collapse;margin:20px 0}
td{padding:10px 0;border-bottom:1px solid #e6e9ef}td:last-child{text-align:right}#total td{font-weight:700;font-size:20px;border:0}
button{font:inherit;padding:10px 26px;border-radius:9px;border:0;background:#1f6feb;color:#fff;font-weight:600}.row{display:flex;gap:12px;justify-content:flex-end}
.ghost{background:#e6e9ef;color:#1d2433}</style>
<div class="card"><h1>Invoice 1042 for Harbor Studio</h1><div class="muted">To: accounts@harbor.example &middot; <span id="due">Due 12 December</span></div>
<table><tr><td>Website redesign</td><td>$980.00</td></tr><tr><td>Hosting, one year</td><td>$180.00</td></tr><tr><td>Domain renewal</td><td>$80.00</td></tr>
<tr id="total"><td>Total</td><td><span id="amount">$1,240.00</span></td></tr></table>
<p class="muted">Thanks for the work this quarter. Let me know if anything looks off.</p>
<div class="row"><button class="ghost">Save draft</button><button id="send">Send</button></div></div>`);

// Chrome full screen on the page, read where its parts sit on the screen.
const profile = nodePath.join(tmp, 'chrome');
const chrome = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--kiosk', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `file://${tmp}/mail.html`], { stdio: 'ignore' });
let port = '';
for (let i = 0; i < 150 && !port; i++, await sleep(200)) { try { port = fs.readFileSync(nodePath.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]!; } catch { /* not yet */ } }
await sleep(4000); // the full-screen animation
const page = ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]).find((t) => t.type === 'page')!;
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
const rects = await new Promise<Record<'total' | 'due' | 'send' | 'card', { x: number; y: number; w: number; h: number }>>((r) => {
  ws.onmessage = (m) => r(JSON.parse(JSON.parse(String(m.data)).result.result.value));
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `JSON.stringify(Object.fromEntries(['total', 'due', 'send', 'card'].map((id) => {
    const b = (document.getElementById(id === 'total' ? 'amount' : id) ?? document.querySelector('.' + id)).getBoundingClientRect();
    const ox = screenX + (outerWidth - innerWidth) / 2, oy = screenY + outerHeight - innerHeight;
    return [id, { x: ox + b.x, y: oy + b.y, w: b.width, h: b.height }];
  })))` } }));
});
ws.close();
console.log('rects', JSON.stringify(rects));

// The helper, with its marks allowed into pictures for this recording only.
const helper = spawn(process.argv[2] ?? 'native/bin/kestrel-helper', [], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, KESTREL_DEMO_CAPTURE: '1' } });
const answers = new Map<number, () => void>();
readline.createInterface({ input: helper.stdout! }).on('line', (l) => { console.log('helper:', l.slice(0, 200)); try { answers.get(JSON.parse(l).id)?.(); } catch { /* not an answer */ } });
let ids = 0;
const call = (cmd: string, args: object = {}) => new Promise<void>((r) => { const id = ++ids; answers.set(id, r); helper.stdin!.write(`${JSON.stringify({ id, cmd, ...args })}\n`); });

const WARP = `import ctypes,sys
class P(ctypes.Structure): _fields_=[('x',ctypes.c_double),('y',ctypes.c_double)]
cg=ctypes.CDLL('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics'); cg.CGWarpMouseCursorPosition.argtypes=[P]
cg.CGWarpMouseCursorPosition(P(float(sys.argv[1]),float(sys.argv[2])))`;
const mouse = (x: number, y: number) => execFileSync('python3', ['-c', WARP, String(x), String(y)]);
let n = 0;
const frame = (ms = 120) => { execFileSync('screencapture', ['-x', '-C', '-t', 'jpg', nodePath.join(tmp, 'f.jpg')]); execFileSync('sips', ['-Z', '1100', '-s', 'formatOptions', '75', nodePath.join(tmp, 'f.jpg'), '--out', nodePath.join(out, `${String(++n).padStart(2, '0')}-${ms}.jpg`)], { stdio: 'ignore' }); };
const hold = async (frames: number, ms: number) => { for (let i = 0; i < frames; i++) { await sleep(250); frame(ms); } };

try {
  await call('hello');
  const { total, due, send, card } = rects;
  const at = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  // 1. The buddy follows the pointer across the page.
  await call('buddy', { on: true, text: 'Reading the invoice' });
  const from = { x: card.x + 60, y: card.y + 40 }, to = at(total);
  mouse(from.x, from.y); await sleep(600); frame(300);
  for (let i = 1; i <= 14; i++) {
    const t = i / 14, x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t + Math.sin(t * Math.PI) * 90;
    mouse(x, y); await sleep(90); frame(110);
  }
  // 2. It marks what matters: the total ringed, then it points at the due date.
  await call('buddy', { on: true, text: 'Checking the total' });
  const ring = { kind: 'circle', x: total.x - 8, y: total.y - 6, w: total.w + 16, h: total.h + 12, text: 'Adds up: $1,240' };
  await call('draw', { seconds: 30, shapes: [ring] }); await hold(3, 400);
  await call('draw', { seconds: 30, shapes: [ring, { kind: 'underline', x: due.x, y: due.y + due.h + 2, w: due.w, h: 0, text: '' }] });
  await call('point', { x: due.x + due.w + 8, y: due.y + due.h / 2, label: 'Due in two weeks', seconds: 3 });
  for (let i = 0; i < 5; i++) { await sleep(60); frame(110); }
  await hold(2, 500);
  // 3. It boxes Send: sending is a step that asks first.
  await call('buddy', { on: true, text: 'Waiting for your yes' });
  await call('draw', { seconds: 30, shapes: [
    { kind: 'box', x: send.x - 6, y: send.y - 6, w: send.w + 12, h: send.h + 12, text: 'Send asks you first' },
    { kind: 'arrow', x: send.x - 90, y: send.y + send.h + 70, w: 78, h: -58, text: '' }] });
  const end = { x: send.x - 120, y: send.y + send.h + 40 };
  for (let i = 1; i <= 8; i++) { const t = i / 8; mouse(to.x + (end.x - to.x) * t, to.y + (end.y - to.y) * t); await sleep(90); frame(110); }
  await hold(4, 600);
  execFileSync('screencapture', ['-x', '-C', nodePath.join(tmp, 'still.png')]);
  execFileSync('sips', ['-Z', '1600', nodePath.join(tmp, 'still.png'), '--out', nodePath.join(out, 'still.png')], { stdio: 'ignore' });
  console.log(`saved ${n} frames and a still to ${out}`);
} finally { helper.stdin!.end(); chrome.kill(); }
