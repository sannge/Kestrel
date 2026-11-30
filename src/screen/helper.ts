// The screen helper: a small native program (Swift on Mac, C# on Windows, both built from native/ at install) that
// Kestrel starts and talks to over its stdin and stdout, one JSON message a line. It takes pictures of the screen,
// lists the controls in the front window, moves the pointer, types and draws. It decides nothing: every request
// comes from a tool call that already went through the door.
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../../native/bin/', import.meta.url));
export const helperFile = (win = process.platform === 'win32') => process.env.KESTREL_HELPER || `${BIN}${win ? 'kestrel-helper.exe' : 'kestrel-helper'}`;

export interface App { name: string; id: string; pid: number; title: string }
/** A control the helper found, in global screen units. */
export interface Control { ref: string; role: string; label: string; frame: [number, number, number, number]; secure?: boolean }
export interface Shot { image: string; mime: 'image/jpeg' | 'image/png'; width: number; height: number; origin: [number, number]; scale: number; app: App; controls?: Control[] }
/** The last look, which numbers the controls and maps picture coordinates back to the screen. */
export interface Look extends Shot { at: number; controls: Control[] }
export interface Access { screen: boolean; control: boolean; platform: string; talkKey?: string }

export class Helper extends EventEmitter {
  readonly file: string; readonly args: string[];
  last: Look | null = null;
  /** The part of the screen the user circled (Control-Command and drag, on a Mac), in screen points. */
  ring: { x: number; y: number; w: number; h: number; at: number } | null = null;
  #proc: ChildProcess | null = null; #ids = 0; #keep = false; #closing = false;
  readonly #wait = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  constructor(file = helperFile(), args: string[] = []) {
    super(); this.file = file; this.args = args;
    this.on('highlight', (m: Record<string, unknown>) => { const x = Number(m.x), y = Number(m.y), w = Number(m.w), h = Number(m.h); if ([x, y, w, h].every(Number.isFinite)) this.ring = { x, y, w, h, at: Date.now() }; });
  }
  /** The circled part, if it was circled in the last two minutes. */
  get circled() { return this.ring && Date.now() - this.ring.at < 120_000 ? this.ring : null; }
  get installed(): boolean { return fs.existsSync(this.file); }

  /** Starts it for good (the talk key and the pointer buddy need it running), restarting it if it stops. */
  async start(): Promise<Access | null> { if (!this.installed) return null; this.#keep = true; return this.call<Access>('hello'); }

  call<T>(cmd: string, args: object = {}, ms = 30_000): Promise<T> {
    let p: ChildProcess;
    try { p = this.#spawn(); } catch (e) { return Promise.reject(e as Error); }
    const id = ++this.#ids;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.#wait.delete(id); reject(new Error(`The screen helper didn't answer in time (${cmd}).`)); }, ms);
      this.#wait.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      p.stdin!.write(`${JSON.stringify({ id, cmd, ...args })}\n`);
    });
  }

  #spawn(): ChildProcess {
    if (this.#proc) return this.#proc;
    if (!this.installed) throw new Error("Screen control isn't installed on this computer (it needs the Mac or Windows app).");
    const p = (this.#proc = spawn(this.file, this.args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, KESTREL_DEMO_CAPTURE: undefined } }));
    readline.createInterface({ input: p.stdout! }).on('line', (l) => this.#line(l));
    p.stdin!.on('error', () => {});
    let ended = false;
    const gone = () => {
      if (ended) return; ended = true;
      for (const w of this.#wait.values()) { clearTimeout(w.timer); w.reject(new Error('The screen helper stopped.')); }
      this.#wait.clear();
      if (this.#proc !== p) return;
      this.#proc = null;
      if (this.#keep && !this.#closing) setTimeout(() => { if (!this.#proc && !this.#closing) this.start().catch(() => {}); }, 3000).unref();
    };
    // 'close' comes once its output is all read, so a reply sent just before it exits still lands; 'exit' is the fallback
    // in case something it started holds the output open.
    p.on('close', gone); p.on('error', gone); p.on('exit', () => setTimeout(gone, 2000).unref());
    return p;
  }

  #line(l: string) {
    let m: { id?: number; ok?: boolean; result?: unknown; error?: string; event?: string };
    try { m = JSON.parse(l); } catch { return; }
    if (m.event) { this.emit(m.event, m); return; }
    const w = this.#wait.get(m.id ?? -1);
    if (!w) return;
    this.#wait.delete(m.id!); clearTimeout(w.timer);
    if (m.ok) w.resolve(m.result ?? {}); else w.reject(new Error(String(m.error ?? 'The screen helper failed.').slice(0, 500)));
  }

  close(): void { this.#closing = true; const p = this.#proc; this.#proc = null; p?.stdin?.end(); p?.kill(); }
}
