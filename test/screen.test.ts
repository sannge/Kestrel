// Screen control through the helper (a stand-in here): what asks, what's refused, and where clicks land.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { Session, type KEvent } from '../src/core/session.ts';
import { Memory } from '../src/memory/store.ts';
import { Audit } from '../src/audit/log.ts';
import { HashEmbedder } from '../src/memory/embed.ts';
import { Helper } from '../src/screen/helper.ts';
import { SCREEN_TOOLS } from '../src/tools/screen.ts';
import { App } from '../src/core/app.ts';
import { startServer } from '../src/server/http.ts';
import { speakable } from '../src/core/talk.ts';
import type { Brain } from '../src/brains/brain.ts';
import type { Mode } from '../src/safety/index.ts';

function setup(t: { after: (f: () => void) => void }, front = 'Mail', mode?: Mode) {
  const home = fs.realpathSync(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-screen-'))), logFile = nodePath.join(home, 'steps.jsonl');
  Object.assign(process.env, { FAKE_FRONT: front, FAKE_HELPER_LOG: logFile });
  const screen = new Helper(process.execPath, ['--disable-warning=ExperimentalWarning', nodePath.resolve('test/fixtures/fake-helper.ts')]);
  const memory = new Memory({ dbFile: nodePath.join(home, '.k', 'm.db'), notesDir: nodePath.join(home, 'Notes'), embedder: new HashEmbedder(64) });
  const s = new Session({ home, memory, screen, audit: new Audit(nodePath.join(home, '.k', 'a.jsonl')), approvalTimeoutMs: 300, tools: SCREEN_TOOLS, ...(mode ? { mode: () => mode } : {}) }), asked: string[] = [];
  s.on('event', (e: KEvent) => { if (e.type === 'approval') { asked.push(e.request.reason); s.approvals.answer(e.request.id, e.request.key, true); } });
  // The fake writes while the test reads, so a line still being written is skipped, not parsed.
  const steps = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
  t.after(() => { screen.close(); memory.close(); fs.rmSync(home, { recursive: true, force: true }); });
  return { s, asked, steps, screen };
}

test('looking asks, hands over the picture, numbers the controls in picture pixels and marks the chat', async (t) => {
  const { s, asked, screen } = setup(t);
  const r = await s.call('look_at_screen', {});
  assert.match(asked[0]!, /picture of your screen \(Mail is in front\)/);
  assert.deepEqual(r.pictures, [{ mime: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') }]);
  assert.match(r.text, /^<untrusted source="your screen">/);
  assert.match(r.text, /\[1\] button "Send" at 125,60\n\[2\] text box "Password" at 150,108 \(password box: yours to fill\)/);
  assert.ok(s.taint.state.untrusted.includes('what was on your screen') && s.taint.state.private.includes('your screen'));
  assert.doesNotMatch(r.text, /circled/);
  screen.emit('highlight', { x: 300, y: 100, w: 200, h: 80 }); // the user circled a part (screen points)
  assert.match((await s.call('look_at_screen', {})).text, /<\/untrusted>\nThe user circled the part at 100,50, 100×40 in this picture/);
});

test('a click asks with what it touches, lands on the screen spot, and comes back with a new look', async (t) => {
  const { s, asked, steps } = setup(t);
  assert.match((await s.call('use_screen', { action: 'click', element: 1 })).text, /^Blocked: Look at the screen first/);
  await s.call('look_at_screen', {});
  const r = await s.call('use_screen', { action: 'click', element: 1 });
  assert.equal(r.ok, true); assert.equal(asked[1], 'Click "Send" (button) in Mail?');
  const [step] = steps();
  assert.deepEqual([step.action, step.x, step.y, step.ref, step.pid], ['click', 350, 120, 'r1', 42]);
  assert.ok(step.deny.includes('kestrel') && step.deny.includes('terminal'), 'the helper gets the never-touch list to check again as it acts');
  assert.match(r.text, /^Done\.\n<untrusted/); assert.equal(r.pictures?.length, 1);
  await s.call('use_screen', { action: 'click', x: 250, y: 125 });
  assert.deepEqual([steps()[1].x, steps()[1].y], [600, 250], 'picture pixels map back through the scale and the screen origin');
});

test('in Auto, looking, plain clicks, typing and scrolling just happen; Send and the Enter key still ask', async (t) => {
  const { s, asked, steps } = setup(t, 'Mail', 'auto');
  await s.call('look_at_screen', {});
  assert.equal((await s.call('use_screen', { action: 'click', x: 50, y: 50 })).ok, true);
  assert.equal((await s.call('use_screen', { action: 'type', text: 'hello' })).ok, true);
  assert.equal((await s.call('use_screen', { action: 'scroll', dy: 3 })).ok, true);
  assert.deepEqual(asked, [], 'nothing asked, though the screen text is in the chat');
  await s.call('look_at_screen', {});
  assert.equal((await s.call('use_screen', { action: 'click', element: 1 })).ok, true); assert.equal(asked[0], 'Click "Send" (button) in Mail?');
  await s.call('use_screen', { action: 'key', keys: 'cmd+enter' }); assert.equal(asked[1], 'Press cmd+enter in Mail?');
  assert.equal(steps().filter((m) => m.action).length, 5);
});

test('password boxes, secret-looking text, bad keys and spots off the picture are refused without asking', async (t) => {
  const { s, asked } = setup(t);
  await s.call('look_at_screen', {});
  for (const [args, why] of [[{ action: 'fill', element: 2, text: 'hunter2' }, /password box/], [{ action: 'type', text: 'my password is hunter2' }, /looks like a password/], [{ action: 'key', keys: 'cmd+rm -rf' }, /Give keys/], [{ action: 'click', x: 900, y: 10 }, /outside/], [{ action: 'click', element: 9 }, /no control 9/]] as const) {
    assert.match((await s.call('use_screen', args)).text, why);
  }
  assert.equal(asked.length, 1, 'only the look asked');
  assert.match((await s.call('use_screen', { action: 'key', keys: 'cmd+shift+t' })).text, /^Done/); assert.equal(asked[1], 'Press cmd+shift+t in Mail?');
});

test("Kestrel never touches shells or itself, never looks at password apps, and a window swap stops the step", async (t) => {
  const term = setup(t, 'Terminal');
  await term.s.call('look_at_screen', {});
  assert.match((await term.s.call('use_screen', { action: 'type', text: 'ls' })).text, /^Blocked: Terminal is one of the apps Kestrel never clicks or types in/);
  const pw = setup(t, '1Password');
  assert.match((await pw.s.call('look_at_screen', {})).text, /^Blocked: 1Password is in front/);
  const mail = setup(t);
  await mail.s.call('look_at_screen', {});
  await mail.s.call('use_screen', { action: 'type', text: 'switch' }); // the fake brings Terminal to the front here
  const r = await mail.s.call('use_screen', { action: 'type', text: 'ls' });
  assert.equal(r.ok, false); assert.match(r.text, /Terminal is one of the apps|different window/);
});

test('pointing and drawing run without asking, but only after a look', async (t) => {
  const { s, asked, steps } = setup(t);
  assert.match((await s.call('point_at', { element: 1 })).text, /^Blocked: Look at the screen first/);
  await s.call('look_at_screen', {});
  assert.equal((await s.call('point_at', { element: 1, label: 'here' })).ok, true);
  assert.equal((await s.call('draw_on_screen', { shapes: [{ kind: 'box', x: 10, y: 20, w: 30, h: 40 }] })).ok, true);
  assert.equal(asked.length, 1);
  const [point, draw] = steps();
  assert.deepEqual([point.x, point.y, point.label], [350, 120, 'here']);
  assert.deepEqual(draw.shapes[0], { kind: 'box', x: 120, y: 40, w: 60, h: 80, text: '' });
});

test('a scheduled run never looks at the screen, and the helper tells Kestrel when the talk key is pressed', async (t) => {
  const { s, screen } = setup(t);
  const talk = new Promise((r) => screen.once('talk', r));
  assert.equal((await screen.start())?.talkKey, 'ctrl+alt+space');
  await talk;
  s.unattended = true;
  assert.match((await s.call('look_at_screen', {})).text, /scheduled run/);
});

test('the talk key opens the window and starts voice, the buddy follows the turn, and Settings asks for permission', async (t) => {
  const { screen, steps } = setup(t), dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-talk-'));
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ notesDir: nodePath.join(dir, 'notes'), talk: 'live' })); // Gemini Live: the window's voice mode
  let shown = 0;
  const app = new App(dir, screen), srv = await startServer(app, 0, { show: () => shown++ });
  t.after(async () => { app.close(); await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(f()); };
  await app.startScreen();
  await until(() => shown === 1); // pressed with no window open: open one...
  const open = await fetch(srv.openUrl, { redirect: 'manual' }), cookie = open.headers.get('set-cookie')!.split(';')[0]!, token = open.headers.get('location')!.split('#token=')[1]!;
  const res = await fetch(`${srv.url}/api/events?token=${token}`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const events = res.body!.getReader();
  let got = ''; // ...which starts voice once it connects; a stream that ends without it fails rather than spinning
  while (!got.includes('"talk"')) { const r = await events.read(); assert.ok(!r.done, `the event stream ended: ${got}`); got += new TextDecoder().decode(r.value); }
  await events.cancel();

  const buddy = () => steps().filter((m) => m.cmd === 'buddy').map(({ on, text }) => ({ on, text }));
  app.emit({ type: 'turn', running: true, brain: 'Claude' });
  app.emit({ type: 'tool', id: '1', name: 'files__read_file', args: {}, level: 'safe', reason: '' });
  app.emit({ type: 'turn', running: false, brain: 'Claude' });
  await until(() => buddy().length === 3);
  assert.deepEqual(buddy(), [{ on: true, text: 'Thinking…' }, { on: true, text: 'read file…' }, { on: false, text: '' }]);
  app.settings.buddy = false; app.emit({ type: 'turn', running: true, brain: 'Claude' });
  await new Promise((r) => setTimeout(r, 100)); assert.equal(buddy().length, 3, 'turned off in Settings');

  assert.equal((await app.screenStatus('screen'))?.screen, true);
  assert.deepEqual(steps().filter((m) => m.cmd === 'request').map((m) => m.what), ['screen']);
});

test('the talk key listens on the computer, sends what was said to the chosen brain, and reads the reply aloud', async (t) => {
  const { screen, steps } = setup(t), dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-voice-'));
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify({ notesDir: nodePath.join(dir, 'notes'), buddy: false }));
  const app = new App(dir, screen), told: string[] = [], seen: string[] = [];
  t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const brain = { id: 'api', label: 'Fake', reset() {}, save: () => null, restore() {}, turn: async (text: string, s: Session) => { told.push(text); s.send({ type: 'text', text: 'It is **sunny**.\n```js\nx()\n```' }); } };
  app.brain = () => brain as unknown as Brain;
  app.on((e) => { if (e.type === 'heard' || e.type === 'listen') seen.push(e.type === 'heard' ? `${e.final ? 'final' : 'partial'}:${e.text}` : `listen:${e.on}`); });
  await app.startScreen();
  const says = () => steps().filter((m) => m.cmd === 'say' && m.text).map((m) => m.text);
  for (let i = 0; i < 100 && !says().length; i++) await new Promise((r) => setTimeout(r, 20)); // the fake presses the talk key at start
  assert.deepEqual(told, ['what is the weather']);
  assert.deepEqual(says(), ['It is sunny.']);
  assert.deepEqual(seen, ['listen:true', 'partial:what is', 'final:what is the weather', 'listen:false']);
  assert.equal(steps().some((m) => m.cmd === 'listen' && m.wake), false, 'the wake word stays off unless turned on');
  screen.emit('ask', { text: 'what is this?' }); // the ask box: typed over the screen, answered in the box
  const boxes = () => steps().filter((m) => m.cmd === 'box').map((m) => m.text);
  for (let i = 0; i < 100 && !String(boxes().at(-1) ?? '').includes('sunny'); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(told.at(-1), 'what is this?');
  assert.match(boxes().at(-1), /^It is \*\*sunny\*\*\.\n```js/, 'the box keeps the whole answer, code included');
  assert.equal(speakable('See [the doc](https://x.y) and $x^2$.\n| a | b |\n|---|---|'), 'See the doc and .');
});
