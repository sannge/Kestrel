import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { Memory } from '../src/memory/store.ts';
import { HashEmbedder } from '../src/memory/embed.ts';
import { chunkMarkdown } from '../src/memory/chunk.ts';
import { evaluate } from '../bench/memory-eval.ts';

const tmp = () => fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kestrel-mem-'));

test('chunks keep the headings above them', () => {
  const c = chunkMarkdown('# Home\n\n## Wifi\nNetwork is Maple.\n\n```\n# not a heading\n```\n');
  assert.equal(c[0]!.heading, 'Home › Wifi');
  assert.match(c[0]!.text, /# not a heading/);
});

test('sync is incremental, follows edits and deletions, and the index rebuilds from the notes', async () => {
  const dir = tmp(), notes = nodePath.join(dir, 'Notes'), dbFile = nodePath.join(dir, 'm.db');
  try {
    fs.mkdirSync(notes);
    fs.writeFileSync(nodePath.join(notes, 'car.md'), 'The Civic needs an oil change every 5,000 miles.');
    let m = new Memory({ dbFile, notesDir: notes });
    assert.deepEqual(await m.sync(), { indexed: 1, removed: 0 });
    assert.deepEqual(await m.sync(), { indexed: 0, removed: 0 }, 'nothing changed, nothing re-read');
    assert.equal((await m.search('oil changes'))[0]?.path, 'car.md');
    const rel = await m.remember('Wifi password is on the router sticker', new Date('2026-11-28T10:00:00Z'));
    assert.equal(rel, 'inbox/2026-11-28.md');
    assert.equal((await m.search('router sticker'))[0]?.path, rel);
    fs.rmSync(nodePath.join(notes, 'car.md'));
    assert.equal((await m.sync()).removed, 1);
    assert.ok(!(await m.search('oil change')).some((h) => h.path === 'car.md'));
    m.close();
    for (const f of fs.readdirSync(dir)) if (f.startsWith('m.db')) fs.rmSync(nodePath.join(dir, f));
    m = new Memory({ dbFile, notesDir: notes, embedder: new HashEmbedder(256) });
    await m.sync();
    assert.equal((await m.search('router sticker'))[0]?.path, rel, 'rebuilt from the notes alone, with another vector size');
    m.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('hybrid search beats plain word matching on the fixed eval set', async () => {
  const corpus = JSON.parse(fs.readFileSync(new URL('../bench/memory-corpus.json', import.meta.url), 'utf8'));
  const r = await evaluate(corpus);
  const k = r.kestrel.all, b = r.baseline.all;
  assert.ok(k.recall5 >= b.recall5 && k.mrr > b.mrr && r.kestrel.paraphrase.recall5 >= r.baseline.paraphrase.recall5, JSON.stringify(r));
});
