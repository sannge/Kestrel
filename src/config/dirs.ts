// Where Kestrel keeps its own files, in each OS's usual place. Tools can never write here (see NO_WRITE in safety/paths).
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';

export function dataDir(env = process.env, platform = process.platform, home = os.homedir()): string {
  if (env.KESTREL_HOME) return env.KESTREL_HOME;
  if (platform === 'win32') return nodePath.join(env.APPDATA ?? nodePath.join(home, 'AppData', 'Roaming'), 'Kestrel');
  if (platform === 'darwin') return nodePath.join(home, 'Library', 'Application Support', 'Kestrel');
  return nodePath.join(env.XDG_DATA_HOME ?? nodePath.join(home, '.local', 'share'), 'kestrel');
}

export interface Settings { brain: 'claude' | 'chatgpt' | 'api'; model?: string; notesDir: string; readOnly: string[]; port: number; voice: boolean }
const DEFAULTS = (home: string): Settings => ({ brain: 'claude', notesDir: nodePath.join(home, 'Documents', 'Kestrel Notes'), readOnly: [], port: 4317, voice: true });

export function loadSettings(dir = dataDir(), home = os.homedir()): Settings {
  const file = nodePath.join(dir, 'settings.json');
  try { return { ...DEFAULTS(home), ...(JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Settings>) }; } catch { return DEFAULTS(home); }
}
export function saveSettings(s: Settings, dir = dataDir()): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(nodePath.join(dir, 'settings.json'), JSON.stringify(s, null, 2), { mode: 0o600 });
}
