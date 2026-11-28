// A tokenizer and expression parser for the small, literal subset of JavaScript that Jarvis's safety tables use.
// Jarvis's test file is read as text and never run: only the tables are taken out of it and checked against Kestrel.

export type Tok = { t: 'str' | 'num' | 'id' | 'p' | 're' | 'dyn'; v: string; at: number };
const PUNCT = ['===', '!==', '...', '=>', '==', '!=', '&&', '||', '??', '?.', '<=', '>='];
const REGEX_AFTER = new Set(['(', ',', '=', ':', '[', '!', '&&', '||', '?', '{', '}', ';', '=>', 'return']);

export function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < src.length;) {
    const c = src[i] as string;
    if (/\s/.test(c)) { i++; continue; }
    if (src.startsWith('//', i)) { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (src.startsWith('/*', i)) { i = src.indexOf('*/', i) + 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1, v = '', dyn = false;
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\') { const n = src[j + 1] as string; v += ({ n: '\n', t: '\t', r: '\r' } as Record<string, string>)[n] ?? n; j += 2; continue; }
        if (c === '`' && src.startsWith('${', j)) dyn = true;
        v += src[j++];
      }
      out.push({ t: dyn ? 'dyn' : 'str', v, at: i }); i = j + 1; continue;
    }
    if (c === '/' && (!out.length || REGEX_AFTER.has(out.at(-1)!.v) && out.at(-1)!.t !== 'str')) {
      let j = i + 1, cls = false;
      while (j < src.length && (src[j] !== '/' || cls)) { if (src[j] === '\\') j++; else if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; j++; }
      j++; while (/[a-z]/.test(src[j] ?? '')) j++;
      out.push({ t: 're', v: src.slice(i, j), at: i }); i = j; continue;
    }
    const num = /^\d[\d_.]*/.exec(src.slice(i, i + 32));
    if (num) { out.push({ t: 'num', v: num[0].replace(/_/g, ''), at: i }); i += num[0].length; continue; }
    const id = /^[A-Za-z_$][\w$]*/.exec(src.slice(i, i + 64));
    if (id) { out.push({ t: 'id', v: id[0], at: i }); i += id[0].length; continue; }
    const p = PUNCT.find((x) => src.startsWith(x, i)) ?? c;
    out.push({ t: 'p', v: p, at: i }); i += p.length;
  }
  return out;
}

export type Node =
  | { k: 'lit'; v: unknown } | { k: 'id'; v: string } | { k: 'arr'; items: Node[] } | { k: 'obj'; props: [string, Node][]; spread: boolean }
  | { k: 'call'; fn: Node; args: Node[] } | { k: 'mem'; obj: Node; prop: Node } | { k: 'arrow'; params: string[]; body: Node }
  | { k: 'un'; op: string; arg: Node } | { k: 'bin'; op: string; l: Node; r: Node } | { k: 'cond'; c: Node; a: Node; b: Node } | { k: 'unknown' };

/** Parses one expression starting at `i`; returns the node and the index after it. Unsupported syntax becomes `unknown`. */
export function parseExpr(toks: Tok[], i: number): [Node, number] {
  const peek = (o = 0) => toks[i + o], eat = (v: string) => (peek()?.v === v ? (i++, true) : false);
  function primary(): Node {
    const t = toks[i++];
    if (!t) return { k: 'unknown' };
    if (t.t === 'str') return { k: 'lit', v: t.v };
    if (t.t === 'num') return { k: 'lit', v: Number(t.v) };
    if (t.t === 'dyn' || t.t === 're') return { k: 'unknown' };
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') return { k: 'lit', v: t.v === 'true' };
      if (t.v === 'null' || t.v === 'undefined') return { k: 'lit', v: t.v === 'null' ? null : undefined };
      if (peek()?.v === '=>') { i++; return { k: 'arrow', params: [t.v], body: cond() }; }
      return { k: 'id', v: t.v };
    }
    if (t.v === '(') {
      const save = i, params: string[] = [];
      while (peek()?.t === 'id' && (toks[i + 1]?.v === ',' || toks[i + 1]?.v === ')')) { params.push(toks[i]!.v); i++; eat(','); }
      if (eat(')') && eat('=>')) { if (peek()?.v === '{') return { k: 'unknown' }; return { k: 'arrow', params, body: cond() }; }
      i = save; const e = cond(); eat(')'); return e;
    }
    if (t.v === '[') { const items: Node[] = []; while (peek() && !eat(']')) { items.push(cond()); eat(','); } return { k: 'arr', items }; }
    if (t.v === '{') {
      const props: [string, Node][] = []; let spread = false;
      while (peek() && !eat('}')) {
        if (eat('...')) { spread = true; cond(); eat(','); continue; }
        const key = toks[i++]!.v;
        props.push([key, eat(':') ? cond() : { k: 'id', v: key }]); eat(',');
      }
      return { k: 'obj', props, spread };
    }
    if (t.v === '!' || t.v === '-') return { k: 'un', op: t.v, arg: postfix(primary()) };
    return { k: 'unknown' };
  }
  function postfix(n: Node): Node {
    for (;;) {
      if (eat('.') || eat('?.')) n = { k: 'mem', obj: n, prop: { k: 'lit', v: toks[i++]!.v } };
      else if (eat('[')) { const p = cond(); eat(']'); n = { k: 'mem', obj: n, prop: p }; }
      else if (eat('(')) { const args: Node[] = []; while (peek() && !eat(')')) { args.push(cond()); eat(','); } n = { k: 'call', fn: n, args }; }
      else return n;
    }
  }
  function binary(): Node {
    let l = postfix(primary());
    while (peek() && ['===', '!==', '&&', '||', '??'].includes(peek()!.v)) { const op = toks[i++]!.v; l = { k: 'bin', op, l, r: postfix(primary()) }; }
    return l;
  }
  function cond(): Node { const c = binary(); if (eat('?')) { const a = cond(); eat(':'); return { k: 'cond', c, a, b: cond() }; } return c; }
  const n = cond();
  return [n, i];
}
