// Commands that read every file in a tree (grep -r, rg, ag, diff -r, and tar or zip, whose archive holds each file's text):
// which words are the folders they search, and whether they see hidden files. find, du and tree only list names.
import type { Word } from './lexer.ts';

export const CONTENT_READERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'findstr', 'diff', 'tar', 'zip', '7z']);
/** Short options whose value is the next word (or the rest of this one), and long ones that take the next word. */
const SHORT: Record<string, string> = { grep: 'efmABCdD', egrep: 'efmABCdD', fgrep: 'efmABCdD', rg: 'efgmABCtTjMEr', ag: 'GgmABCp' };
const LONG = /^--(regexp|file|max-count|after-context|before-context|context|directories|devices|label|include|exclude|exclude-from|exclude-dir|binary-files|group-separator|glob|iglob|type|type-not|type-add|type-clear|threads|max-columns|encoding|replace|max-depth|max-filesize|sort|sortr|colors|context-separator|field-match-separator|path-separator|pre-glob|engine|ignore-file|file-search-regex|ignore|ignore-dir|after|before|depth|path-to-ignore|pager)$/;

/** The folders or files a grep, rg or ag names. The pattern is not one, unless -e or -f gave the pattern instead. */
export function searchOperands(name: string, args: Word[]): Word[] {
  const short = SHORT[name] ?? '', out: Word[] = [];
  let pattern = false, ended = false;
  for (let i = 0; i < args.length; i++) {
    const v = args[i]!.v;
    if (ended || !/^-./.test(v)) { out.push(args[i]!); continue; }
    if (v === '--') { ended = true; continue; }
    if (/^--/.test(v)) { if (/^--(regexp|file)(=|$)/.test(v)) pattern = true; if (LONG.test(v)) i++; continue; }
    for (let j = 1; j < v.length; j++) {
      if (!short.includes(v[j]!)) continue;
      if ('ef'.includes(v[j]!)) pattern = true;
      if (j === v.length - 1) i++; // -e PATTERN, -A 3: the next word is the value
      break;
    }
  }
  return pattern ? out : out.slice(1);
}

/** rg and ag skip hidden files and folders unless told not to. */
export const seesHidden = (name: string, args: Word[]): boolean =>
  !/^(rg|ag)$/.test(name) || args.some((a) => /^(--hidden|--unrestricted|-[a-zA-Z.]*(\.|uu)[a-zA-Z.]*)$/.test(a.v) || (name === 'ag' && /^-[a-zA-Z]*u/.test(a.v)));
