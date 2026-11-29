// Turning text into vectors, chosen in Settings: a small model running inside Kestrel (built-in), any
// OpenAI-compatible /embeddings endpoint such as a local Ollama or LM Studio, or offline word hashing (basic),
// which is also the fallback when the built-in model isn't installed or can't load.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import nodePath from 'node:path';
import { createRequire } from 'node:module';
import type { EmbedSettings } from '../config/dirs.ts';

export interface Embedder { id: string; dim: number; embed(texts: string[]): Promise<Float32Array[]> }

const stem = (w: string): string => w.replace(/(ingly|edly|ing|ed|ies|es|s|ly)$/, (m) => (w.length - m.length >= 3 ? (m === 'ies' ? 'y' : '') : m));
export const words = (t: string): string[] => (t.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? []);

function bucket(feature: string, dim: number): [number, number] {
  const h = createHash('md5').update(feature).digest();
  return [h.readUInt32LE(0) % dim, h[4]! & 1 ? 1 : -1];
}

export class HashEmbedder implements Embedder {
  readonly id: string;
  readonly dim: number;
  constructor(dim = 384) { this.dim = dim; this.id = `hash-${dim}`; }
  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => {
      const v = new Float32Array(this.dim);
      for (const w of words(t)) {
        const s = stem(w), [i, sign] = bucket(`w:${s}`, this.dim);
        v[i]! += 2 * sign;
        const g = `^${s}$`;
        for (let k = 0; k + 3 <= g.length; k++) { const [j, sg] = bucket(`g:${g.slice(k, k + 3)}`, this.dim); v[j]! += sg; }
      }
      const n = Math.hypot(...v) || 1;
      return v.map((x) => x / n);
    });
  }
}

/** Any OpenAI-compatible embeddings endpoint the user configured themselves. */
export class HttpEmbedder implements Embedder {
  readonly id: string;
  readonly dim: number;
  readonly #url: string;
  readonly #model: string;
  readonly #key: string | undefined;
  constructor({ url, model, dim, key }: { url: string; model: string; dim: number; key?: string }) {
    this.#url = url.replace(/\/$/, '') + '/embeddings'; this.#model = model; this.#key = key; this.dim = dim; this.id = `http-${model}-${dim}`;
  }
  async embed(texts: string[]): Promise<Float32Array[]> {
    const res = await fetch(this.#url, {
      method: 'POST', signal: AbortSignal.timeout(30_000),
      headers: { 'content-type': 'application/json', ...(this.#key ? { authorization: `Bearer ${this.#key}` } : {}) },
      body: JSON.stringify({ model: this.#model, input: texts }),
    });
    if (!res.ok) throw new Error(`Embeddings endpoint answered ${res.status}.`);
    const body = (await res.json()) as { data: { embedding: number[]; index: number }[] };
    const data = Array.isArray(body?.data) ? body.data : [];
    if (data.length !== texts.length) throw new Error(`The embedding server returned ${data.length} vectors for ${texts.length} texts.`);
    const bad = data.find((d) => !Array.isArray(d.embedding) || d.embedding.length !== this.dim);
    if (bad) throw new Error(`The embedding server returned vectors of size ${Array.isArray(bad.embedding) ? bad.embedding.length : 0}, but Settings says ${this.dim}.`);
    return data.sort((a, b) => a.index - b.index).map((d) => Float32Array.from(d.embedding));
  }
}

const LOCAL_PKG = '@huggingface/transformers';
/** bge-small-en-v1.5, quantized ONNX, at a pinned revision. Each file is checked against its SHA-256 before it is saved. */
export const LOCAL_MODEL = {
  repo: 'Xenova/bge-small-en-v1.5', rev: 'ea104dacec62c0de699686887e3f920caeb4f3e3',
  files: {
    'config.json': 'fa73f90bf92c8cace1fbcb709626306f2bdbc9ea3e5b5f94b440df9b6aa56350',
    'tokenizer.json': 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66',
    'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
    'onnx/model_quantized.onnx': '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4', // 34 MB
  } as Record<string, string>,
};

/** Downloads the pinned model files once, refusing any whose checksum differs. Returns the folder they are in. */
export async function fetchLocalModel(cacheDir: string, get = fetch): Promise<string> {
  const dir = nodePath.join(cacheDir, ...LOCAL_MODEL.repo.split('/'));
  for (const [file, sha] of Object.entries(LOCAL_MODEL.files)) {
    const out = nodePath.join(dir, ...file.split('/'));
    if (fs.existsSync(out) && sha256(fs.readFileSync(out)) === sha) continue;
    const res = await get(`https://huggingface.co/${LOCAL_MODEL.repo}/resolve/${LOCAL_MODEL.rev}/${file}`, { signal: AbortSignal.timeout(300_000) });
    if (!res.ok) throw new Error(`Couldn't download the embedding model (${res.status}).`);
    const body = Buffer.from(await res.arrayBuffer());
    if (sha256(body) !== sha) throw new Error(`The downloaded ${file} didn't match its checksum, so it was not used.`);
    fs.mkdirSync(nodePath.dirname(out), { recursive: true });
    fs.writeFileSync(`${out}.part`, body); fs.renameSync(`${out}.part`, out);
  }
  return dir;
}
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** bge-small-en-v1.5 (384 numbers) on this computer: notes never leave it. The model loads only from the checked files. */
export class LocalEmbedder implements Embedder {
  readonly id = 'local-bge-small-en-v1.5-q8'; readonly dim = 384;
  readonly #cache: string;
  #pipe?: Promise<(t: string[], o: object) => Promise<{ tolist(): number[][] }>>;
  constructor(cacheDir: string) { this.#cache = cacheDir; }
  static installed(): boolean { try { createRequire(import.meta.url).resolve(LOCAL_PKG); return true; } catch { return false; } }
  async embed(texts: string[]): Promise<Float32Array[]> {
    if (!this.#pipe) {
      this.#pipe = (async () => {
        await fetchLocalModel(this.#cache);
        const t = await import(LOCAL_PKG as string);
        Object.assign(t.env, { allowRemoteModels: false, allowLocalModels: true, localModelPath: this.#cache, useBrowserCache: false, useFSCache: false });
        return t.pipeline('feature-extraction', LOCAL_MODEL.repo, { dtype: 'q8' });
      })();
      this.#pipe.catch(() => (this.#pipe = undefined)); // a failed download is retried next time
    }
    const out = await (await this.#pipe)(texts, { pooling: 'cls', normalize: true });
    return out.tolist().map((v) => Float32Array.from(v));
  }
}

export function makeEmbedder(cfg: EmbedSettings, cacheDir: string, key?: string): Embedder {
  if (cfg.kind === 'endpoint' && cfg.url && cfg.model && cfg.dim) return new HttpEmbedder({ url: cfg.url, model: cfg.model, dim: cfg.dim, key });
  if (cfg.kind === 'builtin' && LocalEmbedder.installed()) return new LocalEmbedder(cacheDir);
  return new HashEmbedder();
}
