// The SQLite file behind memory: notes are cut into chunks, indexed for words (FTS5) and meaning (sqlite-vec).
// Markdown notes stay the source of truth: delete this file and it is rebuilt from them.
import { DatabaseSync } from 'node:sqlite';
import * as vec from 'sqlite-vec';

const VERSION = 1;

/** `embedder` names the model (id) and its vector size (dim): a different model re-embeds every note. */
export function openDb(file: string, { id, dim }: { id: string; dim: number }): DatabaseSync {
  const db = new DatabaseSync(file, { allowExtension: true });
  db.loadExtension(vec.getLoadablePath());
  db.enableLoadExtension(false); // nothing else gets loaded into this process
  db.exec('pragma journal_mode = wal; pragma synchronous = normal; pragma busy_timeout = 5000; pragma foreign_keys = on;');
  const { user_version: v } = db.prepare('pragma user_version').get() as { user_version: number };
  if (v < VERSION) {
    db.exec(`
      create table if not exists meta (key text primary key, value text not null);
      create table if not exists files (path text primary key, sha text not null, mtime integer not null);
      create table if not exists chunks (id integer primary key, path text not null references files(path) on delete cascade,
        heading text not null, text text not null, line integer not null);
      create index if not exists chunks_path on chunks(path);
      create virtual table if not exists chunks_fts using fts5(text, heading, tokenize = 'porter unicode61 remove_diacritics 2');
      pragma user_version = ${VERSION};`);
  }
  const meta = db.prepare('select value from meta where key = ?');
  const had = (meta.get('embedder') ?? meta.get('dim')) as { value: string } | undefined;
  if (had && had.value !== id) db.exec('drop table if exists chunks_vec; delete from chunks_fts; delete from chunks; delete from files;'); // a new model: re-embed everything
  db.exec(`create virtual table if not exists chunks_vec using vec0(embedding float[${dim}] distance_metric=cosine)`);
  db.prepare('insert or replace into meta (key, value) values (?, ?)').run('embedder', id);
  return db;
}

/** Runs `fn` in one transaction: all of it lands, or none of it. */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('begin immediate');
  try { const out = fn(); db.exec('commit'); return out; } catch (e) { db.exec('rollback'); throw e; }
}

export const vecBlob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
