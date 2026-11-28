// The chat survives a restart: what was said (for the window), where each brain was (to carry on), and the taint,
// so quitting and reopening never makes a chat that held private or untrusted text look clean.
import fs from 'node:fs';
import type { TaintState } from '../safety/taint.ts';

export interface Line { who: 'user' | 'bot'; text: string }
export interface SavedChat { v: 1; brain: string; state: unknown; history: Line[]; taint: TaintState }
const MAX_BYTES = 20_000_000, MAX_LINES = 400;

export function loadChat(file: string): SavedChat | null {
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8')) as SavedChat;
    return c.v === 1 && Array.isArray(c.history) && Array.isArray(c.taint?.private) && Array.isArray(c.taint?.untrusted) ? c : null;
  } catch { return null; }
}

export function saveChat(file: string, c: Omit<SavedChat, 'v'>): void {
  let text = JSON.stringify({ v: 1, ...c, history: c.history.slice(-MAX_LINES) });
  if (text.length > MAX_BYTES) text = JSON.stringify({ v: 1, ...c, state: null, history: c.history.slice(-MAX_LINES) }); // too long to carry on: keep the record
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 }); fs.renameSync(tmp, file);
}

export const forgetChat = (file: string) => fs.rmSync(file, { force: true });
