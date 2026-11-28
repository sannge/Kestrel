// Runs the built screen helper the way Kestrel does, on a CI runner: every request must get an answer (an error
// about a missing permission counts), and nothing may crash or hang. Taking control of the screen isn't tried, and
// a listen that waits on the microphone or speech prompt (nobody is there to answer it) is allowed to.
import { Helper } from '../src/screen/helper.ts';

const h = new Helper();
if (!h.installed) { console.error(`No helper at ${h.file}`); process.exit(1); }
const step = async (cmd: string, args: object = {}, waits = false) => {
  try { const r = await h.call<Record<string, unknown>>(cmd, args, 20_000); console.log(`${cmd}: ok`, JSON.stringify(r, (k, v) => (k === 'image' ? `${String(v).length} chars` : v)).slice(0, 300)); return r; }
  catch (e) { const m = (e as Error).message; if (/stopped/.test(m) || (/didn't answer/.test(m) && !waits)) throw e; console.log(`${cmd}: refused (${m})`); return null; }
};
try {
  await step('hello');
  await step('front');
  const shot = await step('look', { maxEdge: 800, controls: true });
  if (shot && !(String(shot.image).length > 100 && Number(shot.width) > 0 && Number(shot.scale) > 0)) throw new Error('A look came back without a picture.');
  await step('point', { x: 100, y: 100, label: 'Here', seconds: 1 });
  await step('draw', { shapes: [{ kind: 'box', x: 50, y: 50, w: 100, h: 60, text: '' }], seconds: 1 });
  await step('draw', { shapes: [] });
  await step('buddy', { on: false });
  await step('box', { text: 'Kestrel check' }); await step('box', { text: '' });
  await step('say', { text: '' });
  await step('listen', { on: true }, true); // a runner can't answer the microphone prompt, so this may wait
  await step('listen', { on: false });
  await step('nonsense');
  console.log('The screen helper answered everything.');
} finally { h.close(); }
