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
import { McpBridge } from '../brains/mcp.ts';
import { TOOLS } from '../tools/index.ts';
import { ToolServers } from '../tools/servers.ts';
import type { LoginEvent } from '../brains/accounts.ts';

export type AppEvent = KEvent | { type: 'turn'; running: boolean; brain: string } | { type: 'error'; message: string } | ({ type: 'login' } & Omit<LoginEvent, 'url'>);

export class App {
  readonly dir: string; readonly home = os.homedir();
  readonly settings: Settings; memory: Memory; readonly audit: Audit; readonly bridge = new McpBridge();
  session: Session; url = '';
  readonly servers: ToolServers;
  #brains = new Map<string, Brain>(); #turn: AbortController | null = null;
  #listeners = new Set<(e: AppEvent) => void>();

  constructor(dir = dataDir()) {
    this.dir = dir; this.settings = loadSettings(dir, this.home);
    this.memory = this.#openMemory();
    this.audit = new Audit(nodePath.join(dir, 'audit.jsonl'));
    this.servers = new ToolServers(nodePath.join(dir, 'mcp.json'));
    this.session = this.#newSession();
  }
  #openMemory(embedder = makeEmbedder(this.settings.embed, nodePath.join(this.dir, 'models'), getSecret('embed_api_key') ?? undefined)): Memory {
    return new Memory({ dbFile: nodePath.join(this.dir, 'memory.db'), notesDir: this.settings.notesDir, embedder });
  }
  /** After the notes folder or embedding model changes: reopen memory (re-indexing if the model differs) in a new chat. */
  reloadMemory(fallback = false): void {
    this.stop(); this.memory.close();
    this.memory = this.#openMemory(fallback ? new HashEmbedder() : undefined);
    this.reset();
  }
  /** Indexes the notes; if the chosen model can't load (say, offline on first run), falls back to basic search and says so. */
  syncMemory(): Promise<void> { // one sync at a time: startup, searches and saves share it
    return (this.#sync ??= this.#syncOnce().finally(() => (this.#sync = null)));
  }
  #sync: Promise<void> | null = null;
  async #syncOnce(): Promise<void> {
    try { await this.memory.sync(); } catch (e) {
      // Only a model that can't embed falls back; a missing folder or a database error is reported as it is.
      if (this.memory.embedder instanceof HashEmbedder || await this.memory.embedder.embed(['ok']).then(() => true, () => false)) throw e;
      const old = this.memory; // swap in place: the chat and a running turn carry on
      this.memory = this.session.memory = this.#openMemory(new HashEmbedder()); old.close();
      await this.memory.sync();
      this.emit({ type: 'status', text: `The embedding model couldn't load (${(e as Error).message.slice(0, 120)}), so memory is using basic search for now.` });
    }
  }
  #newSession(): Session {
    const s = new Session({ home: this.home, memory: this.memory, audit: this.audit, readOnly: this.settings.readOnly, tools: [...TOOLS, ...this.servers.tools] });
    s.on('event', (e) => this.emit(e));
    return s;
  }
  on(f: (e: AppEvent) => void) { this.#listeners.add(f); return () => this.#listeners.delete(f); }
  emit(e: AppEvent) { for (const f of this.#listeners) f(e); }
  get running() { return this.#turn !== null; }

  brain(id = this.settings.brain): Brain {
    let b = this.#brains.get(id);
    if (b) return b;
    if (id === 'claude') b = new ClaudeBrain({ model: this.settings.model });
    else if (id === 'chatgpt') b = new CodexBrain({ bridge: this.bridge, url: () => `${this.url}/mcp` });
    else {
      const apiKey = getSecret('anthropic_api_key') ?? process.env.ANTHROPIC_API_KEY;
      if (!apiKey) throw new Error('No Anthropic API key saved yet. Add one in Settings, or switch to your Claude subscription.');
      b = new ApiBrain({ apiKey, model: this.settings.model });
    }
    this.#brains.set(id, b);
    return b;
  }
  /** Model or key changed: the next message starts its brain fresh with them. */
  forgetBrains() { if (!this.#turn) { for (const b of this.#brains.values()) b.reset(); this.#brains.clear(); } }
  setBrain(id: Settings['brain']) { this.settings.brain = id; saveSettings(this.settings, this.dir); }

  /** Runs one message. A second message while one is running is refused rather than queued. */
  async send(text: string): Promise<void> {
    if (this.#turn) throw new Error('Still working on the last message.');
    const turn = (this.#turn = new AbortController());
    let label = '';
    try { // brain() can throw (no API key yet): that must still reach the window as an error, not vanish.
      const b = this.brain(); label = b.label;
      this.session.newTurn();
      this.audit.write({ kind: 'turn', note: `${b.id}: ${text.slice(0, 200)}` });
      this.emit({ type: 'turn', running: true, brain: label });
      await b.turn(text, this.session, turn.signal);
    } catch (e) { if (!turn.signal.aborted) this.emit({ type: 'error', message: (e as Error).message }); }
    finally { this.#turn = null; this.emit({ type: 'turn', running: false, brain: label }); }
  }
  /** Voice mode's tool calls: Stop and New chat end them, as they end a typed turn. */
  live: { session: Session; stop: AbortController } | null = null;
  stop() { this.#turn?.abort(); this.live?.stop.abort(); this.live = null; this.session.approvals.cancelAll(); }
  /** A new chat: the brains forget, and the taint starts clean because nothing is in the conversation any more. */
  reset() { this.stop(); for (const b of this.#brains.values()) b.reset(); this.session = this.#newSession(); this.emit({ type: 'taint', private: [], untrusted: [] }); }
  /** Connects the user's tool servers (mcp.json). Their tools join this chat once no message is running. */
  async startServers(): Promise<void> {
    await this.servers.start();
    if (!this.#turn) for (const t of this.servers.tools) this.session.tools.set(t.name, t);
    const bad = this.servers.status.filter((s) => !s.ok);
    if (bad.length) this.emit({ type: 'status', text: `Tool server ${bad.map((s) => `${s.name}: ${s.error}`).join('; ')}` });
  }
  close() { this.stop(); this.memory.close(); void this.servers.close(); }
}
