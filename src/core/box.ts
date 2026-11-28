// The ask box (Ctrl+Option+K on a Mac, Ctrl+Alt+K on Windows): a small box over whatever is on screen. What is typed
// goes to the brain like a message in the window, through the same door and the same yes, and the answer streams
// back into the box. The helper keeps the box out of screen pictures, so "what's this?" is about the app beneath it.
import type { App } from './app.ts';

export function startBox(app: App) {
  const show = (text: string) => void app.screen.call('box', { text }, 5000).catch(() => {});
  app.screen.on('ask', async (m: { text?: string }) => {
    const text = String(m.text ?? '').trim();
    if (!text) return;
    if (app.running) return show('Still working on the last message.');
    let reply = '', last = 0, failed = '';
    const off = app.on((e) => {
      if (e.type === 'approval') show('Waiting for your yes in the Kestrel window.');
      if (e.type === 'error') failed = e.message;
      if (e.type !== 'text') return;
      reply += e.text;
      if (Date.now() - last > 120) { last = Date.now(); show(reply.trim()); }
    });
    const before = app.history.length;
    await app.send(app.screen.circled ? `${text}\n\n(I circled part of my screen for this.)` : text).catch(() => {}).finally(off);
    const said = app.history.slice(before).filter((l) => l.who === 'bot').map((l) => l.text).join('\n\n').trim();
    show(said || reply.trim() || failed || 'Done.');
  });
}
