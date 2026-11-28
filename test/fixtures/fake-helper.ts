// A stand-in for the native screen helper, speaking the same protocol: a 1000×500 screen at 2× (so the picture is
// 500×250), Mail in front with a Send button and a password box. Steps it takes are written to FAKE_HELPER_LOG; it presses the talk key at start unless FAKE_QUIET is set.
import fs from 'node:fs';
import readline from 'node:readline';

const log = (m: object) => process.env.FAKE_HELPER_LOG && fs.appendFileSync(process.env.FAKE_HELPER_LOG, `${JSON.stringify(m)}\n`);
let front = { name: process.env.FAKE_FRONT ?? 'Mail', id: 'com.apple.mail', pid: 42, title: 'Inbox' };
const out = (m: object) => process.stdout.write(`${JSON.stringify(m)}\n`);
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l), ok = (result: object = {}) => out({ id: m.id, ok: true, result }), fail = (error: string) => out({ id: m.id, ok: false, error });
  if (m.cmd === 'hello') { ok({ screen: true, control: true, platform: process.env.FAKE_PLATFORM ?? 'fake', talkKey: 'ctrl+alt+space' }); if (!process.env.FAKE_QUIET) out({ event: 'talk' }); return; }
  if (m.cmd === 'front') return ok(front);
  if (m.cmd === 'look') return ok({ image: Buffer.from('jpeg').toString('base64'), mime: 'image/jpeg', width: 500, height: 250, origin: [100, 0], scale: 2, app: front,
    controls: m.controls ? [{ ref: 'r1', role: 'button', label: 'Send', frame: [300, 100, 100, 40] }, { ref: 'r2', role: 'text box', label: 'Password', frame: [300, 200, 200, 30], secure: true }] : [] });
  if (m.cmd === 'act') {
    if (m.pid !== front.pid || m.deny.includes(front.name.toLowerCase())) return fail('A different window came to the front, so nothing was done.');
    log(m); if (m.text === 'switch') front = { name: 'Terminal', id: 'com.apple.Terminal', pid: 7, title: 'zsh' };
    return ok({});
  }
  if (m.cmd === 'point' || m.cmd === 'draw' || m.cmd === 'buddy' || m.cmd === 'box') { log(m); return ok({}); }
  if (m.cmd === 'say' || m.cmd === 'listen') { log(m); ok({}); if (m.cmd === 'listen' && m.on && !m.wake) setTimeout(() => { out({ event: 'heard', text: 'what is', final: false }); out({ event: 'heard', text: 'what is the weather', final: true }); }, 20); return; }
  if (m.cmd === 'request') { log(m); return ok({ screen: true, control: true, platform: 'fake' }); }
  fail(`unknown ${m.cmd}`);
});
