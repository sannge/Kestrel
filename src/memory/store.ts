// Memory: markdown notes on disk, indexed in SQLite, searched by words and by meaning together.
import fs from 'node:fs';
import nodePath from 'node:path';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { openDb, tx, vecBlob } from './db.ts';
import { chunkMarkdown } from './chunk.ts';
import { HashEmbedder, words, type Embedder } from './embed.ts';

export interface Hit { path: string; heading: string; text: string; line: number; score: number }
const RRF_K = 60;
const two = (n: number) => String(n).padStart(2, '0'), hhmm = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export class Memory {
  db: DatabaseSync;
  readonly notes: string;
  embedder: Embedder;
  readonly #dbFile: string;
  readonly #onFallback?: (why: string) => void;
  /** `onFallback` hears when the chosen model can't embed (say, offline on first run) and memory switches to basic search. */
  constructor({ dbFile, notesDir, embedder = new HashEmbedder(), onFallback }: { dbFile: string; notesDir: string; embedder?: Embedder; onFallback?: (why: string) => void }) {
    fs.mkdirSync(notesDir, { recursive: true });
    fs.mkdirSync(nodePath.dirname(dbFile), { recursive: true });
    this.notes = notesDir; this.embedder = embedder; this.#dbFile = dbFile; this.#onFallback = onFallback; this.db = openDb(dbFile, embedder);
  }
  close(): void { this.#closed = true; this.db.close(); }
  #closed = false;

  /** Brings the index up to date with the notes folder: only changed files are re-read. One sync runs at a time:
   *  a call during a sync waits for it and then runs once more (shared by every caller that came meanwhile), so a note
   *  saved mid-sync is still picked up. */
  sync(): Promise<{ indexed: number; removed: number }> {
    if (!this.#running) return this.#start();
    return (this.#queued ??= this.#running.catch(() => {}).then(() => { this.#queued = null; return this.#start(); }));
  }
  #running: Promise<{ indexed: number; removed: number }> | null = null;
  #queued: Promise<{ indexed: number; removed: number }> | null = null;
  #start(): Promise<{ indexed: number; removed: number }> {
    const p = this.#syncOrFallBack().finally(() => { if (this.#running === p) this.#running = null; });
    return (this.#running = p);
  }
  /** Every sync (startup, search_memory, remember, forget) gets the fall-back: the index switches to basic search
   *  in place, so the chat, a running turn and its tools carry on with the same Memory. */
  async #syncOrFallBack(): Promise<{ indexed: number; removed: number }> {
    try { return await this.#syncOnce(); } catch (e) {
      // Only a model that can't embed falls back; a missing folder or a database error is reported as it is.
      if (this.#closed || this.embedder instanceof HashEmbedder || await this.#embeds()) throw e;
      this.db.close(); this.embedder = new HashEmbedder(); this.db = openDb(this.#dbFile, this.embedder);
      const out = await this.#syncOnce();
      this.#onFallback?.((e as Error).message);
      return out;
    }
  }
  #embeds = () => this.embedder.embed(['ok']).then(() => true, () => false);
  async #syncOnce(): Promise<{ indexed: number; removed: number }> {
    const seen = new Set<string>();
    let indexed = 0, failed = 0;
    for (const file of walk(this.notes)) {
      const rel = nodePath.relative(this.notes, file).split(nodePath.sep).join('/');
      seen.add(rel);
      let stat: fs.Stats; try { stat = fs.statSync(file); } catch { continue; } // vanished since the walk
      // A note changed in the last 2 s keeps no mtime, so it is read again next time: a second change in the same tick
      // (a coarse clock: 1 s on HFS+, 2 s on FAT) leaves the mtime as it was, and would never be re-read otherwise.
      const mtime = Date.now() - stat.mtimeMs > 2000 ? Math.floor(stat.mtimeMs) : -1;
      const row = this.db.prepare('select sha, mtime from files where path = ?').get(rel) as { sha: string; mtime: number } | undefined;
      if (row && row.mtime === Math.floor(stat.mtimeMs)) continue;
      let text: string; try { text = fs.readFileSync(file, 'utf8'); } catch { continue; } // unreadable: skip, keep indexing the rest
      const sha = createHash('sha256').update(text).digest('hex');
      if (row?.sha === sha) { this.db.prepare('update files set mtime = ? where path = ?').run(mtime, rel); continue; }
      try { await this.#index(rel, text, sha, mtime); indexed++; } catch (e) {
        // One bad note doesn't stop the rest. But if the model itself can't embed, say so, so the caller can fall back.
        if (!failed++ && !(await this.#embeds())) throw e;
        console.error(`[kestrel] memory: skipped ${rel}: ${(e as Error).message}`);
      }
    }
    const gone = (this.db.prepare('select path from files').all() as { path: string }[]).filter((r) => !seen.has(r.path));
    tx(this.db, () => gone.forEach((r) => this.#drop(r.path)));
    return { indexed, removed: gone.length };
  }

  async #index(rel: string, text: string, sha: string, mtime: number): Promise<void> {
    const chunks = chunkMarkdown(text), vectors = chunks.length ? await this.embedder.embed(chunks.map((c) => `${c.heading}\n${c.text}`)) : [];
    tx(this.db, () => {
      this.#drop(rel);
      this.db.prepare('insert into files (path, sha, mtime) values (?, ?, ?)').run(rel, sha, mtime);
      const add = this.db.prepare('insert into chunks (path, heading, text, line) values (?, ?, ?, ?)');
      const fts = this.db.prepare('insert into chunks_fts (rowid, text, heading) values (?, ?, ?)');
      const vec = this.db.prepare('insert into chunks_vec (rowid, embedding) values (?, ?)');
      chunks.forEach((c, i) => {
        const id = BigInt(add.run(rel, c.heading, c.text, c.line).lastInsertRowid);
        fts.run(id, c.text, c.heading);
        vec.run(id, vecBlob(vectors[i]!));
      });
    });
  }
  #drop(rel: string): void {
    const ids = (this.db.prepare('select id from chunks where path = ?').all(rel) as { id: number }[]).map((r) => BigInt(r.id));
    const fts = this.db.prepare('delete from chunks_fts where rowid = ?'), vec = this.db.prepare('delete from chunks_vec where rowid = ?');
    for (const id of ids) { fts.run(id); vec.run(id); }
    this.db.prepare('delete from files where path = ?').run(rel);
  }

  /** Word search and meaning search, merged by reciprocal rank fusion: a note found by both ranks highest. */
  async search(query: string, k = 5): Promise<Hit[]> {
    const terms = [...new Set(words(query))].slice(0, 32);
    if (!terms.length) return [];
    const ranks = new Map<number, number>();
    const add = (ids: number[]) => ids.forEach((id, r) => ranks.set(id, (ranks.get(id) ?? 0) + 1 / (RRF_K + r + 1)));
    const match = terms.map((t) => `"${t}"`).join(' OR ');
    add((this.db.prepare('select rowid as id from chunks_fts where chunks_fts match ? order by bm25(chunks_fts, 1.0, 0.5) limit 50').all(match) as { id: number }[]).map((r) => r.id));
    // The model gone since the last sync (an endpoint that stopped answering): word search still answers.
    const [qv] = await this.embedder.embed([query]).catch((e: Error) => { console.error('[kestrel] memory: meaning search skipped:', e.message); return []; });
    if (qv) add((this.db.prepare('select rowid as id from chunks_vec where embedding match ? and k = 50 order by distance').all(vecBlob(qv)) as { id: number }[]).map((r) => r.id));
    const top = [...ranks].sort((a, b) => b[1] - a[1]).slice(0, k);
    const get = this.db.prepare('select path, heading, text, line from chunks where id = ?');
    // A sync that ran while the model answered may have dropped a chunk the words found: leave it out.
    return top.flatMap(([id, score]) => { const row = get.get(id) as Omit<Hit, 'score'> | undefined; return row ? [{ ...row, score }] : []; });
  }

  /** Saves a fact to today's inbox note and indexes it straight away. */
  async remember(fact: string, when = new Date()): Promise<string> {
    const rel = `inbox/${today(when)}.md`, file = nodePath.join(this.notes, rel);
    fs.mkdirSync(nodePath.dirname(file), { recursive: true });
    const line = `- ${fact.replace(/\s+/g, ' ').trim()} _(${hhmm(when)})_\n`;
    fs.appendFileSync(file, fs.existsSync(file) ? line : `# Inbox ${today(when)}\n\n${line}`);
    await this.sync();
    return rel;
  }

  /** Removes saved facts (inbox lines) that contain `text`, and says which. Other notes are the user's to edit. */
  async forget(text: string): Promise<string[]> {
    const dir = nodePath.join(this.notes, 'inbox'), needle = text.toLowerCase(), gone: string[] = [];
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.md')) : []) {
      const file = nodePath.join(dir, name), lines = fs.readFileSync(file, 'utf8').split('\n');
      const keep = lines.filter((l) => !(l.startsWith('- ') && l.toLowerCase().includes(needle) && gone.push(l.slice(2))));
      if (keep.length !== lines.length) { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, keep.join('\n')); fs.renameSync(tmp, file); } // whole, or not at all
    }
    if (gone.length) await this.sync();
    return gone;
  }
}

function* walk(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = nodePath.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile() && /\.(md|markdown|txt)$/i.test(e.name)) yield p;
  }
}
