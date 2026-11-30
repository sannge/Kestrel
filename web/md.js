// A small, safe Markdown renderer: everything is escaped first, and links may only be http(s). Charts, timelines,
// tables and maths come from viz.js, which draws them from data, so a reply can never inject markup.
import { chart, esc, isTable, math, table, timeline } from './viz.js';

const text = (s) => esc(s)
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
  .replace(/(^|\s)(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
// `code` and $maths$ first, so neither is touched by the rest. A $ needs no space inside it and no digit after it, so $5 stays money.
const inline = (s) => s.split(/(`[^`]+`|\$[^\s$](?:[^$]*[^\s$])?\$(?!\d))/).map((p, k) => (k % 2 ? (p[0] === '`' ? `<code>${esc(p.slice(1, -1))}</code>` : math(p.slice(1, -1))) : text(p))).join('');
const FENCES = { chart, timeline, math: (b) => math(b, true) };

export function markdown(src) {
  const out = [], lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('```')) {
      const lang = l.slice(3).trim().toLowerCase(), body = [];
      while (++i < lines.length && !lines[i].startsWith('```')) body.push(lines[i]);
      out.push((i < lines.length && Object.hasOwn(FENCES, lang) && FENCES[lang](body.join('\n'))) || `<pre><code>${esc(body.join('\n'))}</code></pre>`); continue; // drawn once it's complete
    }
    if (l.trim().startsWith('$$')) { const body = [l.trim().slice(2)]; while (!body.at(-1).endsWith('$$') && ++i < lines.length) body.push(lines[i]); out.push(math(body.join(' ').replace(/\$\$$/, ''), true)); continue; }
    if (isTable(lines, i)) { const rows = []; while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]); i--; out.push(table(rows, inline)); continue; }
    const h = /^(#{1,4})\s+(.*)/.exec(l);
    if (h) { out.push(`<p><strong>${inline(h[2])}</strong></p>`); continue; }
    const li = /^\s*([-*]|\d+[.)])\s+(.*)/.exec(l);
    if (li) {
      const tag = /\d/.test(li[1]) ? 'ol' : 'ul', items = [];
      for (; i < lines.length; i++) { const m = /^\s*([-*]|\d+[.)])\s+(.*)/.exec(lines[i]); if (!m) { i--; break; } items.push(`<li>${inline(m[2])}</li>`); }
      out.push(`<${tag}>${items.join('')}</${tag}>`); continue;
    }
    if (l.trim()) { const para = [l]; while (i + 1 < lines.length && lines[i + 1].trim() && !/^(```|#|\$\$|\s*\||\s*([-*]|\d+[.)])\s)/.test(lines[i + 1])) para.push(lines[++i]); out.push(`<p>${para.map(inline).join('<br>')}</p>`); }
  }
  return out.join('');
}
