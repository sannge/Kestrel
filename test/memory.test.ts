import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { Memory } from '../src/memory/store.ts';
import http from 'node:http';
import { HashEmbedder, HttpEmbedder, type Embedder } from '../src/memory/embed.ts';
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

test('one note that fails is skipped, an empty note embeds nothing, and syncs take turns', async () => {
  const dir = tmp(), notes = nodePath.join(dir, 'Notes'), hash = new HashEmbedder(64), calls: number[] = [];
  const embedder: Embedder = { id: 'picky', dim: 64, embed: async (t) => { calls.push(t.length); if (!t.length || t.some((x) => x.includes('BOOM'))) throw new Error('nope'); return hash.embed(t); } };
  const err = console.error; console.error = () => {};
  try {
    fs.mkdirSync(notes);
    fs.writeFileSync(nodePath.join(notes, 'bad.md'), 'BOOM'); fs.writeFileSync(nodePath.join(notes, 'empty.md'), '');
    fs.writeFileSync(nodePath.join(notes, 'good.md'), 'The Civic needs an oil change.');
    const m = new Memory({ dbFile: nodePath.join(dir, 'm.db'), notesDir: notes, embedder });
    assert.deepEqual(await m.sync(), { indexed: 2, removed: 0 }, 'the good and the empty note are indexed');
    assert.ok(!calls.includes(0), 'an empty note never asks for vectors');
    assert.equal((await m.search('oil change'))[0]?.path, 'good.md');
    const a = m.sync(), b = m.sync(), c = m.sync();
    assert.equal(b, c, 'calls during a sync share the one that runs after it');
    await Promise.all([a, b]);
    m.close();
  } finally { console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a fact is stamped with the local time, like its note', async () => {
  const dir = tmp(), tz = process.env.TZ; process.env.TZ = 'America/New_York';
  try {
    const m = new Memory({ dbFile: nodePath.join(dir, 'm.db'), notesDir: nodePath.join(dir, 'Notes') });
    const rel = await m.remember('Dentist moved', new Date('2026-11-29T03:45:00Z')); // 22:45 on the 28th in New York
    assert.equal(rel, 'inbox/2026-11-28.md'); assert.match(fs.readFileSync(nodePath.join(dir, 'Notes', rel), 'utf8'), /Dentist moved _\(22:45\)_/);
    m.close();
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an embeddings server whose vectors are the wrong size or count is refused clearly', async (t) => {
  let reply: unknown = {};
  const srv = http.createServer((_q, res) => res.end(JSON.stringify(reply)));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const e = new HttpEmbedder({ url: `http://127.0.0.1:${(srv.address() as { port: number }).port}/v1`, model: 'm', dim: 4 });
  reply = { data: [{ index: 0, embedding: [1, 2, 3] }] };
  await assert.rejects(e.embed(['a']), /vectors of size 3, but Settings says 4/);
  reply = { data: [] };
  await assert.rejects(e.embed(['a']), /0 vectors for 1 texts/);
  reply = { data: [{ index: 0, embedding: [1, 2, 3, 4] }] };
  assert.equal((await e.embed(['a']))[0]!.length, 4);
});

test('a model that stops embedding falls back to basic search on every sync path, and searches still answer by words', async () => {
  const dir = tmp(), notes = nodePath.join(dir, 'Notes'), said: string[] = [];
  let up = true; const hash = new HashEmbedder(32);
  const flaky: Embedder = { id: 'flaky-32', dim: 32, embed: async (t) => { if (!up) throw new Error('offline'); return hash.embed(t); } };
  const err = console.error; console.error = () => {};
  try {
    const m = new Memory({ dbFile: nodePath.join(dir, 'm.db'), notesDir: notes, embedder: flaky, onFallback: (why) => said.push(why) });
    fs.mkdirSync(notes, { recursive: true }); fs.writeFileSync(nodePath.join(notes, 'car.md'), 'The Civic needs an oil change.');
    await m.sync();
    up = false; // the endpoint stops answering: a search with nothing new to index still finds by words
    assert.equal((await m.search('oil change'))[0]?.path, 'car.md');
    const rel = await m.remember('The spare key is under the blue pot'); // the remember tool's own sync, not the app's
    assert.ok(m.embedder instanceof HashEmbedder, 'switched to basic search in place'); assert.deepEqual(said, ['offline']);
    assert.equal((await m.search('spare key'))[0]?.path, rel);
    m.close();
  } finally { console.error = err; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a search while a sync drops the note it matched skips the gone chunk instead of returning an empty hit', async () => {
  const dir = tmp(), notes = nodePath.join(dir, 'Notes'), hash = new HashEmbedder(32);
  let hold: (() => void) | null = null;
  const slow: Embedder = { id: 'slow-32', dim: 32, embed: async (t) => { if (t[0] === 'oil change') await new Promise<void>((r) => (hold = r)); return hash.embed(t); } };
  try {
    fs.mkdirSync(notes, { recursive: true }); fs.writeFileSync(nodePath.join(notes, 'car.md'), 'The Civic needs an oil change.');
    const m = new Memory({ dbFile: nodePath.join(dir, 'm.db'), notesDir: notes, embedder: slow });
    await m.sync();
    const found = m.search('oil change'); // words matched; now waiting on the model
    fs.rmSync(nodePath.join(notes, 'car.md'));
    await m.sync(); // the note is dropped from the index meanwhile
    hold!();
    const hits = await found;
    assert.ok(hits.every((h) => typeof h.path === 'string' && typeof h.text === 'string'), JSON.stringify(hits));
    m.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('forgetting a fact rewrites the inbox note whole: a save that fails leaves it as it was', async () => {
  const dir = tmp(), notes = nodePath.join(dir, 'Notes'), m = new Memory({ dbFile: nodePath.join(dir, 'm.db'), notesDir: notes });
  try {
    const file = nodePath.join(notes, await m.remember('the gate code changed'));
    await m.remember('the dentist is on Tuesday');
    const before = fs.readFileSync(file, 'utf8');
    fs.mkdirSync(`${file}.${process.pid}.tmp`); // the new copy can't be written (EISDIR), as on a full disk
    await assert.rejects(m.forget('dentist'));
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'never half-written in place');
  } finally { m.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a note changed twice within the same clock tick (a coarse file system) is still re-read', async (t) => {
  const dir = tmp(), notes = nodePath.join(dir, 'Notes'), file = nodePath.join(notes, 'n.md');
  fs.mkdirSync(notes); fs.writeFileSync(file, 'The spare key is under the blue pot.');
  const m = new Memory({ dbFile: nodePath.join(dir, 'm.db'), notesDir: notes });
  t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await m.sync();
  const { atime, mtime } = fs.statSync(file);
  fs.writeFileSync(file, 'The spare key is with the neighbour now.'); fs.utimesSync(file, atime, mtime); // same mtime, new text
  await m.sync();
  const hits = await m.search('spare key');
  assert.ok(hits.some((h) => /neighbour/.test(h.text)) && !hits.some((h) => /blue pot/.test(h.text)), JSON.stringify(hits));
});
