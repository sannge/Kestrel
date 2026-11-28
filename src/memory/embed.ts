// Turning text into vectors. The default runs offline and is deterministic (word and letter-trigram features hashed
// into a fixed space), so search works with nothing set up. A real model can be plugged in through any
// OpenAI-compatible /embeddings endpoint, such as a local Ollama or LM Studio.
import { createHash } from 'node:crypto';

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
    return body.data.sort((a, b) => a.index - b.index).map((d) => Float32Array.from(d.embedding));
  }
}
