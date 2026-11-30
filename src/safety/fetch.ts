// The files a download writes: curl -o, wget's default of the address's last name, PowerShell -OutFile, logs and cookie jars.
// Each one is write-checked like any other file the command changes, so `curl -o ~/.zshrc` is a startup file write.
import nodePath from 'node:path';
import { ask, type Verdict } from './verdict.ts';
import type { Word } from './lexer.ts';

/** Short options that take a value, and the ones whose value is a file the program writes (curl and wget). */
const VALUE = { curl: 'AbcCdDeEFHKmoPQrTtuUwxXyYz', wget: 'aABDeIilOoPQRtTUwX' } as const;
const WRITES = { curl: /^(-[oDc]|--(output|dump-header|cookie-jar|trace|trace-ascii|stderr|libcurl|etag-save|hsts|alt-svc))$/, wget: /^(-[Ooa]|--(output-document|output-file|append-output|save-cookies|rejected-log|warc-file))$/ };
const DIR = { curl: /^--output-dir$/, wget: /^(-P|--directory-prefix)$/ };
/** Options that run something, read settings from a file, or let the server pick where files land. */
const UNSURE = {
  curl: /^(-K|--config|-J|--remote-header-name)$/,
  wget: /^(-e|--execute|-r|--recursive|-m|--mirror|-p|--page-requisites|-x|--force-directories|-i|--input-file|--content-disposition|--trust-server-names|--use-askpass|--config)$/,
};

/** The last name in a web address: what curl -O and plain wget save it as. */
function remoteName(u: string, fallback: string): string | null {
  try { return new URL(/^[a-z][\w+.-]*:\/\//i.test(u) ? u : `http://${u}`).pathname.split('/').pop() || fallback; } catch { return null; } // kept encoded, as saved
}

/** Every file a curl, wget or PowerShell download writes, and anything about it I can't follow. */
export function fetchWrites(name: string, args: Word[]): { files: Word[]; unsure: Verdict[] } {
  const files: Word[] = [], unsure: Verdict[] = [];
  if (/^(iwr|irm|invoke-webrequest|invoke-restmethod)$/.test(name)) {
    args.forEach((a, i) => { if (/^-o/i.test(a.v) && args[i + 1]) files.push(args[i + 1]!); }); // -OutFile in any short form
    return { files, unsure };
  }
  const kind = name === 'wget' ? 'wget' : name === 'curl' ? 'curl' : null;
  if (!kind) return { files, unsure };
  const opts: [string, Word | null][] = [], urls: Word[] = [];
  let remote = kind === 'wget', dir: Word | null = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, m = /^(--[\w-]+)=(.*)$/.exec(a.v);
    if (m) { opts.push([m[1]!, { ...a, v: m[2]! }]); continue; }
    if (/^--/.test(a.v)) { const takes = WRITES[kind].test(a.v) || DIR[kind].test(a.v) || UNSURE[kind].test(a.v) && !/^--(remote|recursive|mirror|page|force|content|trust|use)/.test(a.v); opts.push([a.v, takes ? args[++i] ?? null : null]); continue; }
    if (!/^-./.test(a.v)) { urls.push(a); continue; }
    for (let j = 1; j < a.v.length; j++) { // -fsSLo out: the first letter that takes a value takes the rest, or the next word
      const c = a.v[j]!;
      if (kind === 'wget' && c === 'n') { opts.push([`-n${a.v[++j] ?? ''}`, null]); continue; } // -nc, -nH, -np are one option each
      if (!VALUE[kind].includes(c)) { opts.push([`-${c}`, null]); continue; }
      opts.push([`-${c}`, j + 1 < a.v.length ? { ...a, v: a.v.slice(j + 1) } : args[++i] ?? null]);
      break;
    }
  }
  for (const [o, v] of opts) {
    if (UNSURE[kind].test(o)) unsure.push(ask(`That ${name} option (${o}) runs something, reads settings from a file or lets the server name the files.`));
    else if (DIR[kind].test(o)) dir = v;
    else if (WRITES[kind].test(o)) {
      if (kind === 'wget' && /^(-O|--output-document)$/.test(o)) remote = false;
      if (v && v.v !== '-') files.push(v);
    }
    else if (kind === 'curl' && /^(-O|--remote-name|--remote-name-all)$/.test(o)) remote = true;
  }
  if (remote) for (const u of urls) {
    const n = remoteName(u.v, 'index.html');
    files.push(n === null || u.vars || u.subst ? { ...u, vars: true } : { ...u, v: n, glob: false });
  }
  const join = (w: Word): Word => (dir && !/^([/~]|[a-z]:[\\/])/i.test(w.v) ? { ...w, v: nodePath.posix.join(dir.v, w.v), vars: w.vars || dir.vars, subst: w.subst || dir.subst } : w);
  return { files: files.map(join), unsure };
}
