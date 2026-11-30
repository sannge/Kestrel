// Kestrel's running state: one session, the brains, and one turn at a time.
import os from 'node:os';
import nodePath from 'node:path';
import { Session, type KEvent } from './session.ts';
import { Memory } from '../memory/store.ts';
import { HashEmbedder, makeEmbedder } from '../memory/embed.ts';
import { Audit } from '../audit/log.ts';
import { dataDir, loadSettings, saveSettings, type Settings } from '../config/dirs.ts';
import { getSecret } from '../config/secrets.ts';
import type { Brain } from '../brains/brain.ts';
import { ApiBrain } from '../brains/api.ts';
import { ClaudeBrain } from '../brains/claude.ts';
import { CodexBrain } from '../brains/codex.ts';
import { GEMINI_URL, LOCAL_DEFAULT, LocalBrain } from '../brains/local.ts';
import { McpBridge } from '../brains/mcp.ts';
import { TOOLS } from '../tools/index.ts';
import { ToolServers } from '../tools/servers.ts';
import { SCREEN_TOOLS } from '../tools/screen.ts';
import { Helper, type Access } from '../screen/helper.ts';
import { Jobs } from './jobs.ts';
import { Talk } from './talk.ts';
import { startBox } from './box.ts';
import { notify } from './notify.ts';
import { forgetChat, loadChat, saveChat, type Line, type SavedChat } from './chat.ts';
import type { LoginEvent } from '../brains/accounts.ts';

export type AppEvent = KEvent | { type: 'turn'; running: boolean; brain: string } | { type: 'error'; message: string } | ({ type: 'login' } & Omit<LoginEvent, 'url'>) | { type: 'talk' } | { type: 'listen'; on: boolean } | { type: 'heard'; text: string; final: boolean };

export class App {
  readonly dir: string; readonly home = os.homedir();
  readonly settings: Settings; memory: Memory; readonly audit: Audit; readonly bridge = new McpBridge();
  session: Session; url = '';
  readonly servers: ToolServers; readonly jobs: Jobs; readonly screen: Helper;
  #timer?: NodeJS.Timeout; #queue: string[] = [];
  #brains = new Map<string, Brain>(); #turn: AbortController | null = null;
  history: Line[] = []; #saved: SavedChat | null; readonly #chatFile: string;
  #listeners = new Set<(e: AppEvent) => void>();

  constructor(dir = dataDir(), screen = new Helper()) {
    this.dir = dir; this.screen = screen; this.settings = loadSettings(dir, this.home);
    this.memory = this.#openMemory();
    this.audit = new Audit(nodePath.join(dir, 'audit.jsonl'));
    this.servers = new ToolServers(nodePath.join(dir, 'mcp.json'));
    this.jobs = new Jobs(nodePath.join(dir, 'jobs.json'));
    this.#chatFile = nodePath.join(dir, 'chat.json');
    this.#saved = loadChat(this.#chatFile);
    this.session = this.#newSession();
    if (this.#saved) { this.history = this.#saved.history; this.session.taint.restore(this.#saved.taint); }
  }
  #openMemory(embedder = makeEmbedder(this.settings.embed, nodePath.join(this.dir, 'models'), getSecret('embed_api_key') ?? undefined)): Memory {
    const onFallback = (why: string) => this.emit({ type: 'status', text: `The embedding model couldn't load (${why.slice(0, 120)}), so memory is using basic search for now.` });
    return new Memory({ dbFile: nodePath.join(this.dir, 'memory.db'), notesDir: this.settings.notesDir, embedder, onFallback });
  }
  /** After the notes folder or embedding model changes: reopen memory (re-indexing if the model differs) in a new chat. */
  reloadMemory(fallback = false): void {
    this.stop(); this.memory.close();
    this.memory = this.#openMemory(fallback ? new HashEmbedder() : undefined);
    this.reset();
  }
  /** Indexes the notes; if the chosen model can't load, memory itself falls back to basic search and says so (onFallback). */
  async syncMemory(): Promise<void> { await this.memory.sync(); }
  #newSession(): Session {
    // The notes' _raw folder is source material, kept as it came: always read-only, whatever Settings say.
    const s = new Session({ home: this.home, mode: () => this.settings.mode, backups: nodePath.join(this.dir, 'backups'), memory: this.memory, audit: this.audit, jobs: this.jobs, screen: this.screen, readOnly: [...this.settings.readOnly, nodePath.join(this.settings.notesDir, '_raw')], tools: [...TOOLS, ...(this.screen.installed ? SCREEN_TOOLS : []), ...this.servers.tools] });
    s.on('event', (e) => this.emit(e));
    return s;
  }
  on(f: (e: AppEvent) => void) { this.#listeners.add(f); return () => this.#listeners.delete(f); }
  emit(e: AppEvent) {
    if (e.type === 'text') { const last = this.history.at(-1); if (last?.who === 'bot') last.text += e.text; else this.history.push({ who: 'bot', text: e.text }); }
    for (const f of this.#listeners) f(e);
  }
  get running() { return this.#turn !== null; }

  brain(id = this.settings.brain): Brain {
    let b = this.#brains.get(id);
    if (b) return b;
    if (id === 'claude') b = new ClaudeBrain({ model: this.settings.model });
    else if (id === 'local') b = new LocalBrain({ ...(this.settings.local ?? LOCAL_DEFAULT), key: getSecret('local_api_key') ?? undefined });
    else if (id === 'gemini') b = new LocalBrain({ url: GEMINI_URL, model: /^gemini/.test(this.settings.model ?? '') ? this.settings.model! : 'gemini-flash-latest', key: getSecret('gemini_api_key') ?? undefined, gemini: true });
    else if (id === 'chatgpt') b = new CodexBrain({ bridge: this.bridge, url: () => `${this.url}/mcp` });
    else {
      const apiKey = getSecret('anthropic_api_key') ?? process.env.ANTHROPIC_API_KEY;
      if (!apiKey) throw new Error('No Anthropic API key saved yet. Add one in Settings, or switch to your Claude subscription.');
      b = new ApiBrain({ apiKey, model: this.settings.model });
    }
    if (this.#saved?.brain === id) b.restore(this.#saved.state); // carry on where the last run left off
    this.#brains.set(id, b);
    return b;
  }
  /** Model or key changed: the next message starts its brain fresh with them (after the running one, if one is). */
  forgetBrains() { if (this.#turn) { this.#stale = true; return; } for (const b of this.#brains.values()) b.reset(); this.#brains.clear(); }
  #stale = false;
  setBrain(id: Settings['brain']) { this.settings.brain = id; saveSettings(this.settings, this.dir); }

  /** Checks for due reminders and tasks every 20 seconds while Kestrel runs (and once at start, for any it missed). */
  startJobs(everyMs = 20_000): void {
    // A tick that throws (jobs.json can't be saved: disk full, a locked file) is logged; from a timer it would end Kestrel.
    const tick = () => { try { this.tick(); } catch (e) { console.error('[kestrel] reminders:', (e as Error).message); } };
    tick(); this.#timer = setInterval(tick, everyMs); this.#timer.unref();
  }
  tick(now = new Date()): void {
    for (const { job, late } of this.jobs.due(now)) {
      if (job.kind === 'remind') { const text = `Reminder${late ? ' (missed while Kestrel was closed)' : ''}: ${job.text}`; this.emit({ type: 'status', text }); this.notice(text); }
      else this.#queue.push(job.text);
    }
    const task = !this.#turn && this.#queue.shift();
    if (!task) return;
    let refused = false; // a step that needed a yes (or was blocked) did not run, so the task is not done
    const off = this.on((e) => { if (e.type === 'tool' && (e.level === 'ask' || e.level === 'block')) refused = true; });
    void this.send(`Scheduled task: ${task}`, { unattended: true }).then((ok) => {
      off(); const t = task.slice(0, 120);
      this.notice(!ok ? `Scheduled task didn't finish: ${t}` : refused ? `Scheduled task needs you: ${t}` : `Finished: ${t}`);
    });
  }
  /** Desktop notifications (a test swaps this out). */
  notice = notify;

  /** Runs one message: true when the brain finished it, false on an error or Stop. A second message while one is running is refused rather than queued. */
  async send(text: string, { unattended = false } = {}): Promise<boolean> {
    if (this.#turn) throw new Error('Still working on the last message.');
    const turn = (this.#turn = new AbortController());
    let label = '', ran: Brain | undefined; // the brain this turn ran on, even if Settings picked another meanwhile
    try { // brain() can throw (no API key yet): that must still reach the window as an error, not vanish.
      const b = (ran = this.brain()); label = b.label;
      this.session.newTurn(); this.session.unattended = unattended; this.history.push({ who: 'user', text });
      this.audit.write({ kind: 'turn', note: `${b.id}: ${text.slice(0, 200)}` });
      this.emit({ type: 'turn', running: true, brain: label });
      await b.turn(text, this.session, turn.signal);
      return !turn.signal.aborted;
    } catch (e) { if (!turn.signal.aborted) this.emit({ type: 'error', message: (e as Error).message }); return false; }
    finally {
      this.#turn = null; this.session.unattended = false; this.emit({ type: 'turn', running: false, brain: label });
      const b = ran;
      if (b) { this.#saved = { v: 1, brain: b.id, state: b.save(), history: this.history, taint: this.session.taint.state }; try { saveChat(this.#chatFile, this.#saved); } catch (e) { console.error('[kestrel] chat not saved:', (e as Error).message); } }
      if (this.#stale) { this.#stale = false; this.forgetBrains(); } // saved above first, so the fresh brain carries on from it
      if (this.#toolsLate) { this.#toolsLate = false; this.#joinTools(); }
    }
  }
  /** Voice mode's tool calls: Stop and New chat end them, as they end a typed turn. */
  live: { session: Session; stop: AbortController; turn?: number } | null = null;
  stop() { this.#turn?.abort(); this.live?.stop.abort(); this.live = null; this.session.approvals.cancelAll(); }
  /** A new chat: the brains forget, and the taint starts clean because nothing is in the conversation any more. */
  reset() { this.stop(); for (const b of this.#brains.values()) b.reset(); this.session = this.#newSession(); this.history = []; this.#saved = null; forgetChat(this.#chatFile); this.emit({ type: 'taint', private: [], untrusted: [] }); }
  /** Tools of a server taken out of mcp.json (or disabled) leave too: only servers' names hold __. */
  #joinTools() {
    for (const n of [...this.session.tools.keys()]) if (n.includes('__')) this.session.tools.delete(n);
    for (const t of this.servers.tools) this.session.tools.set(t.name, t);
  }
  #toolsLate = false; // servers (re)connected while a message ran: their tools join when it ends
  /** Connects the user's tool servers (mcp.json). Their tools join this chat once no message is running. */
  async startServers(): Promise<void> {
    await this.servers.start();
    if (this.#turn) this.#toolsLate = true; else this.#joinTools();
    const bad = this.servers.status.filter((s) => !s.ok);
    if (bad.length) this.emit({ type: 'status', text: `Tool server ${bad.map((s) => `${s.name}: ${s.error}`).join('; ')}` });
  }
  /** Starts the screen helper: the talk key (Ctrl+Option+Space) and the buddy by the pointer that shows what Kestrel is doing. */
  screenAccess: Access | null = null; talk: Talk | null = null;
  async startScreen(): Promise<void> {
    if (!this.screen.installed) return;
    const talk = (this.talk = new Talk(this));
    // The talk key: Kestrel listens itself, or (with Gemini Live chosen) the window starts voice mode.
    this.screen.on('talk', () => (this.settings.talk === 'live' ? this.emit({ type: 'talk' }) : void talk.toggle()));
    this.screen.on('stop', () => this.stop()); // Ctrl+Option+Esc halts the turn, whatever the mode
    startBox(this);
    this.screenAccess = await this.screen.start().catch((e: Error) => { console.error('[kestrel] screen helper:', e.message); return null; });
    talk.rearm();
    this.on((e) => {
      const text = e.type === 'turn' ? (e.running ? 'Thinking…' : '') : e.type === 'tool' ? `${e.name.replace(/^.*__|_/g, ' ').trim()}…` : e.type === 'approval' ? 'Waiting for your yes' : null;
      if (e.type === 'turn' && !e.running) talk.rearm();
      if (text !== null && this.settings.buddy && this.screenAccess) void this.screen.call('buddy', { on: e.type !== 'turn' || e.running, text }, 5000).catch(() => {});
    });
  }
  async screenStatus(request?: 'screen' | 'control'): Promise<Access | null> {
    if (!this.screen.installed) return null;
    return (this.screenAccess = await this.screen.call<Access>(request ? 'request' : 'hello', request ? { what: request } : {}, 10_000).catch(() => this.screenAccess));
  }
  close() { clearInterval(this.#timer); this.stop(); this.memory.close(); void this.servers.close(); this.screen.close(); }
}
