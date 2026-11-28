// Does memory find the right note? Kestrel's hybrid search against plain shared-word ranking, on a fixed set of
// notes and questions, including paraphrases that share no words with their note ("vehicle" for a note about a car).
//   npm run bench:memory              basic (word hashing) embeddings, offline
//   npm run bench:memory -- --builtin the built-in bge-small model (downloads it once, checksum-verified)
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { Memory } from '../src/memory/store.ts';
import { HashEmbedder, LocalEmbedder, type Embedder } from '../src/memory/embed.ts';

interface Query { q: string; want: string; kind?: 'paraphrase' }
interface Corpus { notes: Record<string, string>; queries: Query[] }
const STOP = new Set('the a an and or but to of in on at for with is are was were be it this that my me i you your what how when where why can do does just like about from have has had will would should could not no yes so if then than our who'.split(' '));
const bag = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]{3,}/g)?.filter((w) => !STOP.has(w)) ?? []);

export function wordMatch(c: Corpus, q: string): string[] {
  const qw = bag(q);
  return Object.entries(c.notes).map(([id, text]) => [id, [...bag(text)].filter((w) => qw.has(w)).length] as const)
    .filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
const score = (ranked: string[][], qs: Query[], only?: (q: Query) => boolean) => {
  let hit = 0, rr = 0, n = 0;
  qs.forEach((q, i) => { if (only && !only(q)) return; n++; const r = ranked[i]!.indexOf(q.want); if (r >= 0 && r < 5) hit++; if (r >= 0) rr += 1 / (r + 1); });
  return { recall5: hit / n, mrr: rr / n };
};
const both = (ranked: string[][], qs: Query[]) => ({ all: score(ranked, qs), paraphrase: score(ranked, qs, (q) => q.kind === 'paraphrase') });

export async function evaluate(corpus: Corpus, embedder: Embedder = new HashEmbedder()) {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-eval-'));
  try {
    const notes = nodePath.join(dir, 'Notes');
    fs.mkdirSync(notes);
    for (const [id, text] of Object.entries(corpus.notes)) fs.writeFileSync(nodePath.join(notes, `${id}.md`), `${text}\n`);
    const m = new Memory({ dbFile: nodePath.join(dir, 'memory.db'), notesDir: notes, embedder });
    await m.sync();
    const kestrel: string[][] = [];
    for (const { q } of corpus.queries) kestrel.push((await m.search(q, 10)).map((h) => h.path.replace(/\.md$/, '')));
    m.close();
    return { kestrel: both(kestrel, corpus.queries), baseline: both(corpus.queries.map(({ q }) => wordMatch(corpus, q)), corpus.queries) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

if (import.meta.main) {
  const corpus = JSON.parse(fs.readFileSync(new URL('./memory-corpus.json', import.meta.url), 'utf8')) as Corpus;
  const builtin = process.argv.includes('--builtin');
  const embedder = builtin ? new LocalEmbedder(process.env.KESTREL_MODELS ?? nodePath.join(os.tmpdir(), 'kestrel-models')) : new HashEmbedder();
  const r = await evaluate(corpus, embedder), pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const line = (name: string, s: ReturnType<typeof both>) => console.log(`  ${name.padEnd(22)} recall@5 ${pct(s.all.recall5)}  MRR ${s.all.mrr.toFixed(3)}   paraphrases: recall@5 ${pct(s.paraphrase.recall5)}  MRR ${s.paraphrase.mrr.toFixed(3)}`);
  console.log(`${corpus.queries.length} questions (${corpus.queries.filter((q) => q.kind).length} paraphrases) over ${Object.keys(corpus.notes).length} notes`);
  line('word match', r.baseline); line(`Kestrel (${embedder.id})`, r.kestrel);
  const k = r.kestrel, b = r.baseline;
  // Always at least as good as word matching; the real model must also find paraphrases that word matching can't.
  process.exitCode = k.all.recall5 >= b.all.recall5 && k.all.mrr > b.all.mrr && (!builtin || k.paraphrase.recall5 > b.paraphrase.recall5) ? 0 : 1;
}
