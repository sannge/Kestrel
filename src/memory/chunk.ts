// Cuts a markdown note into chunks that each carry the headings above them, so a hit reads well on its own.
export interface Chunk { heading: string; text: string; line: number }

const MAX = 900;

export function chunkMarkdown(md: string): Chunk[] {
  const out: Chunk[] = [], trail: string[] = [];
  let buf: string[] = [], start = 1, fence = false;
  const flush = (line: number) => {
    const text = buf.join('\n').trim();
    if (text) for (let i = 0; i < text.length; i += MAX) out.push({ heading: trail.filter(Boolean).join(' › '), text: text.slice(i, i + MAX), line: start });
    buf = []; start = line;
  };
  md.split(/\r?\n/).forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const h = !fence && /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) { flush(i + 1); trail.length = h[1]!.length - 1; trail[h[1]!.length - 1] = h[2]!.trim(); start = i + 2; return; }
    if (!fence && !l.trim() && buf.join('\n').length > MAX / 2) { flush(i + 2); return; }
    buf.push(l);
  });
  flush(0);
  return out;
}
