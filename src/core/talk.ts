// Talking with the chosen brain, on this computer: the helper turns speech into text with the computer's own
// recogniser, the words go to the brain like a typed message, and the reply is read aloud with the computer's own
// voice, with or without the window open. "Hey Kestrel" (off unless turned on in Settings) starts it hands-free.
import type { App } from './app.ts';

/** What a reply sounds like: no code, charts, links or Markdown marks, and not too long to listen to. */
export const speakable = (md: string) => md.replace(/```[\s\S]*?```/g, ' ').replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^\s*\|.*\|\s*$/gm, ' ').replace(/[`*_#>~|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 1200);

const BUSY = "I'm still working on something else, so I didn't take that. Ask again when I'm done.";

export class Talk {
  readonly app: App; listening = false; speaking = false;
  constructor(app: App) {
    this.app = app;
    app.screen.on('heard', (m: { text?: string; final?: boolean }) => void this.#heard(String(m.text ?? ''), m.final === true));
  }
  get #h() { return this.app.screen; }
  /** The talk key or the wake word: start listening, or stop if already listening. Speaking stops either way. */
  async toggle(): Promise<void> {
    void this.#h.call('say', { text: '' }, 5000).catch(() => {});
    if (this.listening) { await this.#listen(false); return this.rearm(); }
    if (this.app.running) return this.app.emit({ type: 'status', text: 'Still working on the last message.' });
    await this.#listen(true);
  }
  /** The wake word listens whenever Kestrel isn't listening, working or speaking. */
  rearm(): void {
    if (this.app.settings.wake && !this.listening && !this.speaking && !this.app.running && this.app.screenAccess) void this.#h.call('listen', { on: true, wake: true }, 60_000).catch((e: Error) => this.app.emit({ type: 'status', text: `"Hey Kestrel" isn't listening: ${e.message}` }));
  }

  async #listen(on: boolean) {
    this.listening = on; this.app.emit({ type: 'listen', on });
    try { await this.#h.call('listen', { on }, 60_000); } catch (e) { this.listening = false; this.app.emit({ type: 'listen', on: false }); this.app.emit({ type: 'error', message: (e as Error).message }); }
  }
  async #heard(text: string, final: boolean) {
    if (!this.listening) return;
    this.app.emit({ type: 'heard', text, final });
    if (!final) return;
    this.listening = false; this.app.emit({ type: 'listen', on: false });
    if (!text.trim()) return this.rearm();
    const before = this.app.history.length, busy = this.app.running; // say so, rather than drop it, while a scheduled task runs
    if (busy) this.app.emit({ type: 'status', text: BUSY }); else await this.app.send(text).catch(() => {});
    const reply = busy ? BUSY : this.app.history.slice(before).filter((l) => l.who === 'bot').map((l) => l.text).join('\n');
    this.speaking = true;
    try { await this.#say(speakable(reply)); } finally { this.speaking = false; }
    this.rearm();
  }
  #say(text: string) { return text ? this.#h.call('say', { text }, 300_000).catch(() => {}) : Promise.resolve(); }
}
