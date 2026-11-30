// Expand a shell wildcard the way the shell would, so `cat ~/.ss*/id_*` is checked as the files it really names.
import fs from 'node:fs';
import nodePath from 'node:path';

const posix = nodePath.posix;
const MAX = 500;

function toRegex(seg: string, caseless: boolean): RegExp {
  let re = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i] as string;
    if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '[') { const j = seg.indexOf(']', i + 1); if (j > i) { re += '[' + seg.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'; i = j; } else re += '\\['; }
    else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, caseless ? 'i' : '');
}

/**
 * The paths an absolute, forward-slash pattern matches. `null` means too many to check (or `**`, which reaches
 * everywhere, or more names than `budget` lets it look at): the caller should ask. Like the shell, `*` only matches a
 * leading dot when the pattern starts with one.
 */
export function expandGlob(pattern: string, caseless = process.platform !== 'linux', budget = { left: Infinity }): string[] | null {
  if (pattern.includes('**')) return null;
  const segs = pattern.split('/');
  let found = [segs[0] === '' ? '/' : (segs[0] as string) + '/'];
  for (const seg of segs.slice(1)) {
    if (!seg) continue;
    if (!/[*?[]/.test(seg)) { found = found.map((d) => posix.join(d, seg)); continue; }
    const re = toRegex(seg, caseless), next: string[] = [];
    for (const dir of found) {
      let names: string[] = [];
      try { names = fs.readdirSync(dir); } catch { continue; }
      if ((budget.left -= names.length) < 0) return null;
      for (const n of names) if (re.test(n) && (seg.startsWith('.') || !n.startsWith('.'))) next.push(posix.join(dir, n));
      if (next.length > MAX) return null;
    }
    found = next;
    if (!found.length) return []; // nothing matched this far, so nothing deeper can
  }
  return found.filter((p) => { try { fs.lstatSync(p); return true; } catch { return false; } });
}
