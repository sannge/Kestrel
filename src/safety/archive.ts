// tar, zip and 7z: the archive a command writes, options that run another program or pack the files a list names,
// and options that delete what they pack. GNU tar takes any unambiguous start of a long option (--to-c is --to-command).
import type { Word } from './lexer.ts';

const UNSURE: Record<string, RegExp> = {
  tar: /^(-[IFT]|--(use|to-c|checkpoint-a|inf|new-v|rsh|rmt|files))/, zip: /^(-TT|--unzip|-[a-zA-Z]*@|--names-stdin|-[ix]@)/, '7z': /^-a?[ix]@/,
};
const DELETES: Record<string, RegExp> = { tar: /^--rem/, zip: /^(-[a-zA-Z0-9]*m[a-zA-Z0-9]*|--move)$/, '7z': /^-sdel$/ };

/** tar's -f archive (in -czf x, czf x, -fx or --file=x) when the command creates or adds to it. */
function tarFile(args: Word[]): Word[] {
  let letters = '', out: Word[] = [];
  args.forEach((a, i) => {
    const old = i === 0 && /^[a-zA-Z]+$/.test(a.v), m = /^-([a-zA-Z]*?)f(.*)$/.exec(a.v), long = /^--file(=(.*))?$/.exec(a.v);
    if (/^-[a-zA-Z]/.test(a.v) || old) letters += (old ? a.v : a.v.slice(1)).replace(/f.*$/, '');
    if (long) out = long[1] ? [{ ...a, v: long[2]! }] : args[i + 1] ? [args[i + 1]!] : [];
    else if (m || (old && a.v.includes('f'))) out = m?.[2] ? [{ ...a, v: m[2] }] : args[i + 1] ? [args[i + 1]!] : [];
  });
  const creates = /[cruA]/.test(letters) || args.some((a) => /^--(create|append|update|catenate|concatenate|delete)$/.test(a.v));
  return creates ? out.filter((w) => w.v !== '-') : [];
}

/** writes: the archive file; srcs: what it packs; unsure: runs a program or reads names from a list; deletes: removes what it packed. */
export function archive(name: string, args: Word[], pos: Word[]): { writes: Word[]; srcs: Word[]; unsure: boolean; deletes: boolean } {
  const writes = name === 'tar' ? tarFile(args) : name === 'zip' ? pos.slice(0, 1) : name === '7z' && /^[aud]$|^rn$/.test(pos[0]?.v ?? '') ? pos.slice(1, 2) : [];
  const srcs = name === 'tar' ? pos.filter((p) => !writes.includes(p)) : pos.slice(name === '7z' ? 2 : 1);
  const has = (re?: RegExp) => !!re && args.some((a) => re.test(a.v));
  return { writes: writes.filter((w) => w.v !== '-'), srcs, unsure: has(UNSURE[name]), deletes: has(DELETES[name]) };
}
