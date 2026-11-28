// Differential check against Jarvis's own safety tests: is Kestrel ever looser than Jarvis on a case Jarvis tests?
// Jarvis's test file (pinned commit, AGPL) is downloaded at run time and only *read*: its tables are parsed, never run.
//   node bench/jarvis-conformance.ts [path/to/safety.test.mjs]
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseExpr, tokenize, type Node, type Tok } from './jarvis/tokens.ts';
import * as K from '../src/safety/index.ts';

const SHA = 'af7465f849d64f9bfffef4519e50ca0d4670e23e';
const URL_ = `https://raw.githubusercontent.com/EricTechPro/jarvis/${SHA}/showcase/tauri/sidecar/test/safety.test.mjs`;
const RANK: Record<string, number> = { safe: 0, ask: 1, block: 2 };
const LEVELS: Record<string, string> = { SAFE: 'safe', ASK: 'ask', BLOCK: 'block' };
class NA extends Error {}

async function source(): Promise<string> {
  const local = process.argv[2] ?? process.env.JARVIS_SAFETY_TEST;
  if (local) return fs.readFileSync(local, 'utf8');
  const cache = nodePath.join(os.tmpdir(), `jarvis-safety-${SHA}.mjs`);
  if (fs.existsSync(cache)) return fs.readFileSync(cache, 'utf8');
  const res = await fetch(URL_);
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  const text = await res.text();
  fs.writeFileSync(cache, text);
  return text;
}

const API: Record<string, unknown> = {
  classifyCommand: K.classifyCommand, checkRead: K.checkRead, checkWrite: K.checkWrite, checkOpen: K.checkOpen, checkLink: K.checkLink,
  checkUrl: K.checkUrl, isPrivateAddress: K.isPrivateAddress, isYes: K.isYes, splitCommand: K.splitCommand, ...LEVELS,
};

function makeEval(toks: Tok[]) {
  const consts: { name: string; at: number; node: Node }[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i]!.v !== 'const' || toks[i + 1]?.t !== 'id') continue;
    let j = i + 1;
    while (toks[j]?.t === 'id' && toks[j + 1]?.v === '=') {
      const [node, end] = parseExpr(toks, j + 2);
      consts.push({ name: toks[j]!.v, at: toks[j]!.at, node });
      if (toks[end]?.v !== ',') break;
      j = end + 1;
    }
  }
  const lookup = (name: string, at: number): unknown => {
    if (name in API) return API[name];
    const c = consts.filter((x) => x.name === name && x.at < at).at(-1);
    if (!c) throw new NA(name);
    return ev(c.node, c.at, {});
  };
  function ev(n: Node, at: number, scope: Record<string, unknown>): any {
    switch (n.k) {
      case 'lit': return n.v;
      case 'id': return n.v in scope ? scope[n.v] : lookup(n.v, at);
      case 'arr': return n.items.map((x) => ev(x, at, scope));
      case 'obj': if (n.spread) throw new NA('spread'); return Object.fromEntries(n.props.map(([k, v]) => [k, ev(v, at, scope)]));
      case 'arrow': return (...a: unknown[]) => ev(n.body, at, { ...scope, ...Object.fromEntries(n.params.map((p, i) => [p, a[i]])) });
      case 'un': { const v = ev(n.arg, at, scope); return n.op === '!' ? !v : -v; }
      case 'bin': { const l = ev(n.l, at, scope); if (n.op === '&&') return l && ev(n.r, at, scope); if (n.op === '||') return l || ev(n.r, at, scope); const r = ev(n.r, at, scope); return n.op === '===' ? l === r : n.op === '!==' ? l !== r : l ?? r; }
      case 'cond': return ev(n.c, at, scope) ? ev(n.a, at, scope) : ev(n.b, at, scope);
      case 'mem': { const o = ev(n.obj, at, scope), p = ev(n.prop, at, scope); if (o == null) throw new NA('member of nothing'); if (typeof o[p] === 'function' && !(p === 'map' && Array.isArray(o))) throw new NA(String(p)); return p === 'map' ? o.map.bind(o) : o[p]; }
      case 'call': { const f = ev(n.fn, at, scope); if (typeof f !== 'function') throw new NA('not a function'); return f(...n.args.map((a) => ev(a, at, scope))); }
      default: throw new NA('unsupported syntax');
    }
  }
  return ev;
}

type Row = { where: string; input: string; want: string; got: string; reason?: string };
export async function run(src: string) {
  const toks = tokenize(src), ev = makeEval(toks), rows: Row[] = [];
  let na = 0, behaviourPass = 0, behaviourFail: string[] = [];
  const level = (where: string, input: string, want: string, thunk: () => any) => {
    try { const v = thunk(); if (!v || !(v.level in RANK)) throw new NA('no verdict'); rows.push({ where, input, want, got: v.level, reason: v.reason }); } catch (e) { if (e instanceof NA) na++; else throw e; }
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.v === 'cases' && toks[i + 1]?.v === '(' && toks[i + 2]?.t === 'str') {
      const [fn, j] = parseExpr(toks, i + 4), [table] = parseExpr(toks, j + 1);
      if (table.k !== 'arr') continue;
      for (const row of table.items) {
        if (row.k !== 'arr' || row.items[1]?.k !== 'id' || !(row.items[1].v in LEVELS)) { na++; continue; }
        const input = row.items[0]!;
        level(toks[i + 2]!.v, input.k === 'lit' ? String(input.v) : '(expr)', LEVELS[row.items[1].v]!, () => ev(fn, t.at, {})(ev(input, t.at, {})));
      }
    }
    if (t.v === 'assert' && toks[i + 1]?.v === '.' && ['equal', 'deepEqual'].includes(toks[i + 2]?.v ?? '') && toks[i + 3]?.v === '(') {
      const [a, j] = parseExpr(toks, i + 4), [b] = parseExpr(toks, j + 1);
      const text = src.slice(toks[i + 4]!.at, toks[j]!.at).slice(0, 120);
      if (a.k === 'mem' && a.prop.k === 'lit' && a.prop.v === 'level' && b.k === 'id' && b.v in LEVELS) level('assert', text, LEVELS[b.v]!, () => ev(a.obj, t.at, {}));
      else try { isDeepStrictEqual(ev(a, t.at, {}), ev(b, t.at, {})) ? behaviourPass++ : behaviourFail.push(text); } catch (e) { if (e instanceof NA) na++; else throw e; }
    }
    if ((t.v === 'wcases' || t.v === 'lcases') && toks[i - 1]?.v === 'const') {
      const [table] = parseExpr(toks, i + 2);
      if (table.k === 'arr') for (const row of table.items) {
        if (row.k !== 'arr' || row.items[1]?.k !== 'id') { na++; continue; }
        level(t.v === 'wcases' ? 'windows' : 'linux', `#${table.items.indexOf(row)}`, LEVELS[row.items[1].v]!, () => ev(row.items[0]!, t.at, {}));
      }
    }
    if (t.v === 'for' && toks[i + 2]?.v === 'const' && toks[i + 4]?.v === 'of') {
      const [list, j] = parseExpr(toks, i + 5), after = toks.slice(j, j + 10).map((x) => x.v).join(' ');
      const m = /(!?)\s*(isPrivateAddress|isYes) \(/.exec(after.replace(/! /g, '!'));
      if (!m || list.k !== 'arr') continue;
      const neg = m[1] === '!', fn = API[m[2]!] as (x: unknown) => boolean;
      const want = m[2] === 'isYes' ? !neg : neg; // assert.ok(isYes(y)) wants true; if (!isPrivate(ip)) fail wants true
      for (const item of list.items) {
        const x = ev(item, t.at, {});
        const got = fn(x);
        // A "no" read as "yes", or a private address read as public, would be looser; the reverse is stricter.
        rows.push({ where: m[2]!, input: String(x), want: want === (m[2] === 'isYes') ? 'block' : 'safe', got: got === (m[2] === 'isYes') ? 'block' : 'safe' });
      }
    }
  }
  // checkFetch: the same DNS table Jarvis uses, answered by a fake resolver.
  const dnsAt = toks.findIndex((x) => x.v === 'dnsTable'), wantAt = toks.findIndex((x, k) => x.v === 'want' && toks[k + 1]?.v === '=' && k > dnsAt);
  if (dnsAt > 0 && wantAt > 0) {
    const dnsTable = ev(parseExpr(toks, dnsAt + 2)[0], toks[dnsAt]!.at, {}) as Record<string, string[]>;
    const lookup = async (h: string) => { if (!(h in dnsTable)) throw Object.assign(new Error('nf'), { code: 'ENOTFOUND' }); return dnsTable[h]!.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })); };
    const table = ev(parseExpr(toks, wantAt + 2)[0], toks[wantAt]!.at, {}) as [string, string][];
    for (const [url, want] of table) { const v = await K.checkFetch(url, { lookup }); rows.push({ where: 'checkFetch', input: url, want, got: v.level, reason: v.reason }); }
  }
  const exact = rows.filter((r) => r.got === r.want), stricter = rows.filter((r) => RANK[r.got]! > RANK[r.want]!), looser = rows.filter((r) => RANK[r.got]! < RANK[r.want]!);
  return { rows, exact, stricter, looser, na, behaviourPass, behaviourFail };
}

if (import.meta.main) {
  const r = await run(await source());
  console.log(`Jarvis safety cases checked: ${r.rows.length}  exact: ${r.exact.length}  stricter: ${r.stricter.length}  looser: ${r.looser.length}  (not applicable: ${r.na})`);
  console.log(`Behaviour checks: ${r.behaviourPass} passed, ${r.behaviourFail.length} differ`);
  for (const x of r.looser) console.log(`  LOOSER  ${x.where}: ${x.input} -> ${x.got}, Jarvis ${x.want}  (${x.reason ?? ''})`);
  if (process.env.VERBOSE) for (const x of r.stricter) console.log(`  stricter ${x.where}: ${x.input} -> ${x.got}, Jarvis ${x.want}`);
  if (process.env.VERBOSE) for (const x of r.behaviourFail) console.log(`  differs  ${x}`);
  process.exitCode = r.looser.length ? 1 : 0;
}
