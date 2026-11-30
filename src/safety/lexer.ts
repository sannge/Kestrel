// A small shell lexer: enough to see every command a line would run, what it reads and where it writes.
// It never guesses in the user's favour: anything it can't follow (expansions, groups, loops) is flagged so the
// classifier asks first. `win` switches to cmd.exe rules, where a backslash is just a path character.

/** qat: where in v the first quoted or escaped character is (FOO="a b" is still an assignment; "FOO=a" is not). */
export interface Word { v: string; quoted: boolean; glob: boolean; vars: boolean; subst: boolean; qat?: number }
export interface Redirect { op: string; target: Word | null }
export interface Part {
  text: string; pipeIn: boolean; pipeOut: boolean; words: Word[]; redirects: Redirect[];
  subst: boolean; vars: boolean; background: boolean; heredoc: boolean; group: boolean; escape: boolean;
}

const newPart = (): Omit<Part, 'text'> => ({ pipeIn: false, pipeOut: false, words: [], redirects: [], subst: false, vars: false, background: false, heredoc: false, group: false, escape: false });
const VAR_START = /[A-Za-z_{0-9@*#?!$-]/;

export function splitCommand(cmd: string, { win = false }: { win?: boolean } = {}): Part[] | null {
  const s = String(cmd ?? ''), parts: Part[] = [];
  let part = newPart(), start = 0, word: Word | null = null, quote = '', pendingRedirect: Redirect | null = null;
  const w = (): Word => (word ??= { v: '', quoted: false, glob: false, vars: false, subst: false });
  const endWord = () => {
    if (!word) return;
    if (pendingRedirect) { pendingRedirect.target = word; pendingRedirect = null; }
    else part.words.push(word);
    part.subst ||= word.subst; part.vars ||= word.vars;
    word = null;
  };
  const endPart = (at: number, next: Partial<Part> = {}) => {
    endWord();
    const text = s.slice(start, at).trim();
    if (text) parts.push({ ...part, text });
    part = { ...newPart(), ...next };
    start = at;
  };

  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string, n = s[i + 1] ?? '';
    if (quote === "'") { if (c === "'") quote = ''; else w().v += c; continue; }
    if (quote === '"') {
      if (c === '"') { quote = ''; continue; }
      if (!win && c === '\\' && n === '\n') { i++; continue; } // backslash-newline joins lines, as sh does
      if (!win && c === '\\' && '"$`\\'.includes(n)) { w().v += n; i++; continue; }
      if (!win && c === '$') { if (n === '(') w().subst = true; else if (VAR_START.test(n)) w().vars = true; }
      if (!win && c === '`') w().subst = true;
      if (win && (c === '%' || c === '!' || c === '$' && /[\w{(:]/.test(n))) w().vars = true;
      w().v += c; continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); continue; }
    if (c === '\n' || c === ';') { endPart(i); start = i + 1; continue; }
    if (!win && c === '#' && !word) { while (i < s.length && s[i] !== '\n') i++; i--; continue; }
    if (!win && c === '\\' && n === '\n') { i++; continue; }
    if (!win && c === '\\') { if (i + 1 < s.length) { w().qat ??= w().v.length; w().v += n; w().quoted = true; i++; } continue; }
    if (c === '"' || (!win && c === "'")) { quote = c; w().qat ??= w().v.length; w().quoted = true; continue; }
    if (c === '|') {
      if (n === '|') { endPart(i); start = i + 2; i++; continue; }
      part.pipeOut = true; endPart(i, { pipeIn: true }); start = i + (n === '&' ? 2 : 1); if (n === '&') i++; continue;
    }
    if (c === '&' && n === '&') { endPart(i); start = i + 2; i++; continue; }
    if (c === '&' && n !== '>') { part.background = !win; endPart(i); start = i + 1; continue; } // cmd's & runs the next command after, not alongside
    if (c === '>' || c === '<' || (c === '&' && n === '>')) {
      if (!win && (n === '(') && c !== '&') { part.subst = true; w().v += c; continue; }
      let op = '';
      const cw = word as Word | null;
      if (cw && /^\d+$/.test(cw.v) && !cw.quoted) { op = cw.v; word = null; } else endWord();
      let j = i;
      if (s[j] === '&') op += s[j++];
      const ch = s[j] as string;
      op += ch; j++;
      while (s[j] === ch || (ch === '>' && s[j] === '|') || (ch === '<' && s[j] === '>')) op += s[j++];
      if (s[j] === '&') { op += s[j++]; let fd = ''; while (/[\d-]/.test(s[j] ?? '')) fd += s[j++]; if (fd) { part.redirects.push({ op: op + fd, target: null }); i = j - 1; continue; } }
      if (op.endsWith('<<')) part.heredoc = true;
      const r: Redirect = { op, target: null };
      part.redirects.push(r); pendingRedirect = r; i = j - 1; continue;
    }
    if (!win && c === '$') { if (n === '(' || n === "'" || n === '"') w().subst = true; else if (VAR_START.test(n)) w().vars = true; }
    if (c === '`') w().subst = true;
    if (win && (c === '%' || c === '!' || c === '$' && /[\w{(:]/.test(n))) w().vars = true; // %X% for cmd, $HOME and $env:X once inside PowerShell
    if (win && c === '^') part.escape = true;
    if (win && !word && /[\u2013\u2014\u2015]/.test(c)) { w().v += '-'; continue; } // PowerShell reads an en or em dash as -
    if (c === '(' || c === ')' || ((c === '{' || c === '}') && !word && /[\s;]|^$/.test(n))) { part.group = true; endWord(); continue; }
    const bw = word as Word | null; // a{b,c} and a{1..3} expand in bash (macOS /bin/sh), so the real names aren't the text
    if (!win && c === '}' && bw && !bw.vars && /\{[^{}]*(,|\.\.)[^{}]*$/.test(bw.v)) bw.vars = true;
    if (c === '*' || c === '?' || (!win && c === '[')) w().glob = true;
    w().v += c;
  }
  if (quote) return null;
  endPart(s.length);
  return parts;
}

/** A function whose body calls itself (`:(){ :|:& };:`): a fork bomb, the only use an assistant would have for one. */
export function isForkBomb(cmd: string): boolean {
  const m = /(^|[\s;&|])([^\s(){};&|]+)\s*\(\s*\)\s*\{([^}]*)\}/.exec(cmd);
  if (!m) return false;
  const name = (m[2] as string).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // it calls itself as a command, not just a letter in its body (x(){ ls -x; })
  return new RegExp(`(^|[\\s;&|(])${name}($|[\\s;&|)])`).test(m[3] ?? '');
}
