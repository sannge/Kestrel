// Kestrel's running state: one session, the brains, and one turn at a time.
import os from 'node:os';
import nodePath from 'node:path';
import { Session, type KEvent } from './session.ts';
import { Memory } from '../memory/store.ts';
import { HttpEmbedder } from '../memory/embed.ts';
import { Audit } from '../audit/log.ts';
import { dataDir, loadSettings, saveSettings, type Settings } from '../config/dirs.ts';
import { getSecret } from '../config/secrets.ts';
import type { Brain } from '../brains/brain.ts';
import { ApiBrain } from '../brains/api.ts';
import { ClaudeBrain } from '../brains/claude.ts';
import { CodexBrain } from '../brains/codex.ts';
import { McpBridge } from '../brains/mcp.ts';

export type AppEvent = KEvent | { type: 'turn'; running: boolean; brain: string } | { type: 'error'; message: string };

export class App {
  readonly dir: string; readonly home = os.homedir();
  readonly settings: Settings; readonly memory: Memory; readonly audit: Audit; readonly bridge = new McpBridge();
  session: Session; url = '';
  #brains = new Map<string, Brain>(); #turn: AbortController | null = null;
  #listeners = new Set<(e: AppEvent) => void>();

  constructor(dir = dataDir()) {
    this.dir = dir; this.settings = loadSettings(dir, this.home);
    const embedUrl = process.env.KESTREL_EMBED_URL;
    this.memory = new Memory({ dbFile: nodePath.join(dir, 'memory.db'), notesDir: this.settings.notesDir, ...(embedUrl ? { embedder: new HttpEmbedder({ url: embedUrl, model: process.env.KESTREL_EMBED_MODEL ?? 'nomic-embed-text', dim: Number(process.env.KESTREL_EMBED_DIM ?? 768) }) } : {}) });
    this.audit = new Audit(nodePath.join(dir, 'audit.jsonl'));
    this.session = this.#newSession();
  }
  #newSession(): Session {
    const s = new Session({ home: this.home, memory: this.memory, audit: this.audit, readOnly: this.settings.readOnly });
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
  setBrain(id: Settings['brain']) { this.settings.brain = id; saveSettings(this.settings, this.dir); }

  /** Runs one message. A second message while one is running is refused rather than queued. */
  async send(text: string): Promise<void> {
    if (this.#turn) throw new Error('Still working on the last message.');
    const b = this.brain(), turn = (this.#turn = new AbortController());
    this.session.newTurn();
    this.audit.write({ kind: 'turn', note: `${b.id}: ${text.slice(0, 200)}` });
    this.emit({ type: 'turn', running: true, brain: b.label });
    try { await b.turn(text, this.session, turn.signal); }
    catch (e) { if (!turn.signal.aborted) this.emit({ type: 'error', message: (e as Error).message }); }
    finally { this.#turn = null; this.emit({ type: 'turn', running: false, brain: b.label }); }
  }
  stop() { this.#turn?.abort(); this.session.approvals.cancelAll(); }
  /** A new chat: the brains forget, and the taint starts clean because nothing is in the conversation any more. */
  reset() { this.stop(); for (const b of this.#brains.values()) b.reset(); this.session = this.#newSession(); this.emit({ type: 'taint', private: [], untrusted: [] }); }
  close() { this.stop(); this.memory.close(); }
}
