// The files a download writes: curl -o, wget's default of the address's last name, PowerShell -OutFile, logs and cookie jars.
// Each one is write-checked like any other file the command changes, so `curl -o ~/.zshrc` is a startup file write.
import nodePath from 'node:path';
import { ask, type Verdict } from './verdict.ts';
import type { Word } from './lexer.ts';

/** Short options that take a value, and the ones whose value is a file the program writes (curl and wget). */
const VALUE = { curl: 'AbcCdDeEFHKmoPQrTtuUwxXyYz', wget: 'aABDeIilOoPQRtTUwX' } as const;
const WRITES = { curl: /^(-[oDc]|--(output|dump-header|cookie-jar|trace|trace-ascii|stderr|libcurl|etag-save|hsts|alt-svc))$/, wget: /^(-[Ooa]|--(output-document|output-file|append-output|save-cookies|rejected-log|warc-file|hsts-file))$/ };
/** Other long options that take the next word as their value (--header "A: b", --tries 3), so it isn't taken for an address. */
const TAKES = {
  curl: /^--(header|proxy-header|user-agent|referer|retry|retry-delay|retry-max-time|max-time|connect-timeout|max-redirs|limit-rate|max-filesize|proxy|noproxy|resolve|connect-to|cacert|capath|cert|key|cert-type|key-type|pass|interface|range|continue-at|oauth2-bearer|data|data-raw|data-binary|data-urlencode|data-ascii|form|form-string|json|user|proxy-user|cookie|request|url|write-out|time-cond|ciphers|dns-servers|local-port|socks5|socks5-hostname|aws-sigv4|variable|upload-file|netrc-file|unix-socket|expect100-timeout|keepalive-time|parallel-max|rate|etag-compare)$/,
  wget: /^--(header|user-agent|referer|tries|timeout|dns-timeout|connect-timeout|read-timeout|wait|waitretry|limit-rate|quota|user|password|http-user|http-password|proxy-user|proxy-password|ftp-user|ftp-password|post-data|post-file|body-data|body-file|method|load-cookies|certificate|private-key|ca-certificate|ca-directory|bind-address|level|accept|reject|accept-regex|reject-regex|domains|exclude-domains|include-directories|exclude-directories|cut-dirs|default-page|restrict-file-names|progress|local-encoding|remote-encoding|secure-protocol|max-redirect|retry-on-http-error|base|ciphers)$/,
};
/** Options that send something of the user's: data, files, a login or cookies. A plain header is no more than the address itself. */
const SENDS = {
  curl: /^(-[dFTXubn]|--(data(-\w+)?|form(-string)?|json|upload-file|request|post\w*|user|proxy-user|cookie|oauth2-bearer|aws-sigv4|url-query|variable|netrc(-\w+)?))$/, // -n: the saved .netrc login
  wget: /^(--(post-data|post-file|body-data|body-file|method|user|password|http-user|http-password|proxy-user|proxy-password|ftp-user|ftp-password|load-cookies|ask-password))$/,
};
const LOGIN_HEADER = /^\s*(@|(proxy-)?authorization\s*:|cookie\s*:|[\w-]*(token|key|auth|secret)[\w-]*\s*:)/i;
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

/** Every file a curl, wget or PowerShell download writes, anything about it I can't follow, and whether it sends data out. */
export function fetchWrites(name: string, args: Word[]): { files: Word[]; unsure: Verdict[]; sends: boolean } {
  const files: Word[] = [], unsure: Verdict[] = [];
  let sends = false;
  if (/^(iwr|irm|invoke-webrequest|invoke-restmethod)$/.test(name)) {
    args.forEach((a, i) => { if (/^-o/i.test(a.v) && args[i + 1]) files.push(args[i + 1]!); }); // -OutFile in any short form
    // PowerShell takes any start of a parameter's name (-Bo, -Me, -H): a body, a method, headers, a form or a login.
    const p = (a: string) => /^-[a-z]+$/i.test(a) && ['body', 'infile', 'method', 'headers', 'form', 'credential', 'token', 'websession', 'sessionvariable'].some((f) => f.startsWith(a.slice(1).toLowerCase()));
    return { files, unsure, sends: args.some((a) => p(a.v.replace(/:.*$/, ''))) };
  }
  const kind = name === 'wget' ? 'wget' : name === 'curl' ? 'curl' : null;
  if (!kind) return { files, unsure, sends: true };
  const opts: [string, Word | null][] = [], urls: Word[] = [];
  let remote = kind === 'wget', dir: Word | null = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, m = /^(--[\w-]+)=(.*)$/.exec(a.v);
    if (m) { opts.push([m[1]!, { ...a, v: m[2]! }]); continue; }
    if (/^--/.test(a.v)) { const takes = WRITES[kind].test(a.v) || DIR[kind].test(a.v) || TAKES[kind].test(a.v) || UNSURE[kind].test(a.v) && !/^--(remote|recursive|mirror|page|force|content|trust|use)/.test(a.v); opts.push([a.v, takes ? args[++i] ?? null : null]); continue; }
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
    if (o === '--url') { if (v) urls.push(v); continue; }
    if (SENDS[kind].test(o) || /^(-H|--(proxy-)?header)$/.test(o) && LOGIN_HEADER.test(v?.v ?? '@')) sends = true;
    if (kind === 'wget' && /^(-b|--background)$/.test(o)) unsure.push(ask('That download keeps running in the background.'));
    if (kind === 'curl' && /^(-w|--write-out)$/.test(o) && /%output\{/.test(v?.v ?? '')) unsure.push(ask('That curl -w writes to a file it names inside the format.'));
    if (UNSURE[kind].test(o)) unsure.push(ask(`That ${name} option (${o}) runs something, reads settings from a file or lets the server name the files.`));
    else if (DIR[kind].test(o)) dir = v;
    else if (WRITES[kind].test(o)) {
      if (kind === 'wget' && /^(-O|--output-document)$/.test(o)) remote = false;
      if (v && v.v !== '-') files.push(v);
    }
    else if (kind === 'curl' && /^(-O|--remote-name|--remote-name-all)$/.test(o)) remote = true;
  }
  // curl expands {a,b} and [1-3] in an address itself, and -o "#1" names each file after what matched.
  const globs = kind === 'curl' && !opts.some(([o]) => /^(-g|--globoff)$/.test(o)) && urls.some((u) => /[{[]/.test(u.v));
  if (globs) files.forEach((f, i) => { if (/#\d/.test(f.v)) files[i] = { ...f, vars: true }; });
  if (remote) for (const u of urls) {
    const n = remoteName(u.v, 'index.html');
    files.push(n === null || u.vars || u.subst || globs ? { ...u, vars: true } : { ...u, v: n, glob: false });
  }
  const join = (w: Word): Word => (dir && !/^([/~]|[a-z]:[\\/])/i.test(w.v) ? { ...w, v: nodePath.posix.join(dir.v, w.v), vars: w.vars || dir.vars, subst: w.subst || dir.subst } : w);
  return { files: files.map(join), unsure, sends };
}
