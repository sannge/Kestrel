// A small, safe Markdown renderer: everything is escaped first, and links may only be http(s).
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
  .replace(/(^|\s)(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');

export function markdown(src) {
  const out = [], lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('```')) { const body = []; while (++i < lines.length && !lines[i].startsWith('```')) body.push(lines[i]); out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`); continue; }
    const h = /^(#{1,4})\s+(.*)/.exec(l);
    if (h) { out.push(`<p><strong>${inline(h[2])}</strong></p>`); continue; }
    const li = /^\s*([-*]|\d+[.)])\s+(.*)/.exec(l);
    if (li) {
      const tag = /\d/.test(li[1]) ? 'ol' : 'ul', items = [];
      for (; i < lines.length; i++) { const m = /^\s*([-*]|\d+[.)])\s+(.*)/.exec(lines[i]); if (!m) { i--; break; } items.push(`<li>${inline(m[2])}</li>`); }
      out.push(`<${tag}>${items.join('')}</${tag}>`); continue;
    }
    if (l.trim()) { const para = [l]; while (i + 1 < lines.length && lines[i + 1].trim() && !/^(```|#|\s*([-*]|\d+[.)])\s)/.test(lines[i + 1])) para.push(lines[++i]); out.push(`<p>${para.map(inline).join('<br>')}</p>`); }
  }
  return out.join('');
}
