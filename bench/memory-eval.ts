// Does memory find the right note? Kestrel's hybrid search against a plain shared-word ranking (the approach Jarvis
// uses to pick facts), on a fixed set of notes and questions. Reports recall@5 and MRR for both.
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { Memory } from '../src/memory/store.ts';

interface Corpus { notes: Record<string, string>; queries: { q: string; want: string }[] }
const STOP = new Set('the a an and or but to of in on at for with is are was were be it this that my me i you your what how when where why can do does just like about from have has had will would should could not no yes so if then than our who'.split(' '));
const bag = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]{3,}/g)?.filter((w) => !STOP.has(w)) ?? []);

export function wordMatch(c: Corpus, q: string): string[] {
  const qw = bag(q);
  return Object.entries(c.notes).map(([id, text]) => [id, [...bag(text)].filter((w) => qw.has(w)).length] as const)
    .filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
const score = (ranked: string[][], c: Corpus) => {
  let hit = 0, rr = 0;
  c.queries.forEach(({ want }, i) => { const r = ranked[i]!.indexOf(want); if (r >= 0 && r < 5) hit++; if (r >= 0) rr += 1 / (r + 1); });
  return { recall5: hit / c.queries.length, mrr: rr / c.queries.length };
};

export async function evaluate(corpus: Corpus) {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-eval-'));
  try {
    const notes = nodePath.join(dir, 'Notes');
    fs.mkdirSync(notes);
    for (const [id, text] of Object.entries(corpus.notes)) fs.writeFileSync(nodePath.join(notes, `${id}.md`), `${text}\n`);
    const m = new Memory({ dbFile: nodePath.join(dir, 'memory.db'), notesDir: notes });
    await m.sync();
    const kestrel: string[][] = [];
    for (const { q } of corpus.queries) kestrel.push((await m.search(q, 10)).map((h) => h.path.replace(/\.md$/, '')));
    m.close();
    return { kestrel: score(kestrel, corpus), baseline: score(corpus.queries.map(({ q }) => wordMatch(corpus, q)), corpus) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

if (import.meta.main) {
  const corpus = JSON.parse(fs.readFileSync(new URL('./memory-corpus.json', import.meta.url), 'utf8')) as Corpus;
  const r = await evaluate(corpus), pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  console.log(`${corpus.queries.length} questions over ${Object.keys(corpus.notes).length} notes`);
  console.log(`  word match   recall@5 ${pct(r.baseline.recall5)}  MRR ${r.baseline.mrr.toFixed(3)}`);
  console.log(`  Kestrel      recall@5 ${pct(r.kestrel.recall5)}  MRR ${r.kestrel.mrr.toFixed(3)}`);
  process.exitCode = r.kestrel.recall5 >= r.baseline.recall5 && r.kestrel.mrr > r.baseline.mrr ? 0 : 1;
}
