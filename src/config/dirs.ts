// Where Kestrel keeps its own files, in each OS's usual place. Tools can never write here (see NO_WRITE in safety/paths).
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { MODES, type Mode } from '../safety/mode.ts';

export function dataDir(env = process.env, platform = process.platform, home = os.homedir()): string {
  if (env.KESTREL_HOME) return env.KESTREL_HOME;
  if (platform === 'win32') return nodePath.join(env.APPDATA || nodePath.join(home, 'AppData', 'Roaming'), 'Kestrel');
  if (platform === 'darwin') return nodePath.join(home, 'Library', 'Application Support', 'Kestrel');
  return nodePath.join(env.XDG_DATA_HOME || nodePath.join(home, '.local', 'share'), 'kestrel');
}

/** builtin: a small model that runs inside Kestrel; endpoint: any OpenAI-compatible server (Ollama, LM Studio); basic: offline word hashing. */
export interface EmbedSettings { kind: 'builtin' | 'endpoint' | 'basic'; url?: string; model?: string; dim?: number }
export interface Settings { brain: 'claude' | 'chatgpt' | 'api' | 'local' | 'gemini'; local?: { url: string; model: string }; model?: string; notesDir: string; readOnly: string[]; port: number; voice: boolean; embed: EmbedSettings; buddy: boolean; talk: 'local' | 'live'; wake: boolean; mode: Mode; autoUpdate: boolean }
const DEFAULTS = (home: string): Settings => ({ brain: 'claude', notesDir: nodePath.join(home, 'Documents', 'Kestrel Notes'), readOnly: [], port: 4317, voice: true, embed: { kind: 'builtin' }, buddy: true, talk: 'local', wake: false, mode: 'auto', autoUpdate: true });

export function loadSettings(dir = dataDir(), home = os.homedir()): Settings {
  const file = nodePath.join(dir, 'settings.json');
  const d = DEFAULTS(home);
  let s: Partial<Settings> = {};
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Settings>; } catch { /* missing or damaged: defaults */ }
  const merged = { ...d, ...s };
  let embed = d.embed; try { embed = cleanEmbed(merged.embed); } catch { /* a broken embeddings setting: the default */ }
  const readOnly = Array.isArray(merged.readOnly) ? merged.readOnly.filter((p): p is string => typeof p === 'string') : d.readOnly;
  return { ...merged, embed, readOnly, brain: ['claude', 'chatgpt', 'api', 'local', 'gemini'].includes(merged.brain) ? merged.brain : d.brain, mode: MODES.includes(merged.mode) ? merged.mode : d.mode, notesDir: typeof merged.notesDir === 'string' && nodePath.isAbsolute(merged.notesDir) ? merged.notesDir : d.notesDir };
}
export function saveSettings(s: Settings, dir = dataDir()): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = nodePath.join(dir, 'settings.json'), tmp = `${file}.${process.pid}.tmp`; // write then rename, so a crash never leaves half a file
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 }); fs.renameSync(tmp, file);
}

/** A notes folder from the page: a full path (~ allowed), never empty. */
export function cleanNotesDir(v: unknown, home: string): string {
  const s = typeof v === 'string' ? v.trim().replace(/^~(?=$|[\\/])/, home) : '';
  if (!s || !nodePath.isAbsolute(s)) throw new Error('The notes folder needs a full path, like ~/Documents/Kestrel Notes.');
  return nodePath.normalize(s);
}

/** A model server on this computer (or the user's own network): an http(s) address and a model name. */
export function cleanLocal(v: unknown): { url: string; model: string } {
  const x = (v ?? {}) as Record<string, unknown>, url = String(x.url ?? '').trim().replace(/\/$/, ''), model = String(x.model ?? '').trim();
  if (!/^https?:\/\/[^\s]+$/.test(url) || !model || model.length > 200) throw new Error('A local model needs its server\'s http(s) address and a model name.');
  return { url, model };
}

/** Settings from the page are checked, not trusted: a known kind, an http(s) address, a sane model name and size. */
export function cleanEmbed(e: unknown): EmbedSettings {
  const x = (e ?? {}) as Record<string, unknown>, kind = ['builtin', 'endpoint', 'basic'].includes(x.kind as string) ? (x.kind as EmbedSettings['kind']) : 'builtin';
  if (kind !== 'endpoint') return { kind };
  const url = String(x.url ?? '').trim(), model = String(x.model ?? '').trim().slice(0, 200), dim = Number(x.dim);
  if (!/^https?:\/\/[^\s]+$/.test(url) || !model || !Number.isInteger(dim) || dim < 8 || dim > 8192) throw new Error('An embeddings server needs an http(s) address, a model name and its vector size.');
  return { kind, url, model, dim };
}
