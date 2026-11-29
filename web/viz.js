// Visual cards in chat, drawn here from plain data the brain writes, never from its HTML: charts (```chart with JSON),
// timelines (```timeline), tables (Markdown pipes) and maths (TeX in $...$, turned into the browser's own MathML).
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : `${+n.toFixed(2)}`);
const nice = (v) => { if (v <= 0) return 0; const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };

/** {"type":"bar"|"line","title":"…","labels":[…],"series":[{"name":"…","values":[…]}],"unit":"…"}: at most 5 series, 60 points. */
export function chart(src) {
  let c; try { c = JSON.parse(src); } catch { return null; }
  const labels = (Array.isArray(c?.labels) ? c.labels : []).slice(0, 60).map(String);
  const series = (Array.isArray(c?.series) ? c.series : []).slice(0, 5).map((s, k) => ({ name: String(s?.name ?? `Series ${k + 1}`), values: labels.map((_, i) => Number(s?.values?.[i] ?? NaN)) }));
  if (!labels.length || !series.length) return null;
  const all = series.flatMap((s) => s.values.filter(Number.isFinite)), unit = c.unit ? ` ${esc(c.unit)}` : '';
  const max = Math.max(0, ...all), min = Math.min(0, ...all), step = nice((max - min) / 4) || 1, lo = Math.floor(min / step) * step, hi = Math.max(Math.ceil(max / step) * step, lo + step), W = 560, H = 240, L = 48, B = 28, T = 10, R = 10;
  const x = (i) => L + ((W - L - R) * (i + 0.5)) / labels.length, y = (v) => T + ((H - T - B) * (hi - v)) / (hi - lo), band = (W - L - R) / labels.length;
  const grid = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, k) => { const v = lo + step * k; return `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`; }).join('');
  const every = Math.ceil(labels.length / 10), xs = labels.map((l, i) => (i % every ? '' : `<text class="tick" x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(l.slice(0, 12))}</text>`)).join('');
  const tip = (s, i) => `<title>${esc(labels[i])} · ${esc(s.name)}: ${fmt(s.values[i])}${unit}</title>`;
  const marks = c.type === 'line'
    ? series.map((s, k) => {
      const pts = s.values.map((v, i) => (Number.isFinite(v) ? [x(i), y(v)] : null));
      const d = pts.reduce((a, p, i) => (p ? `${a}${a && pts[i - 1] ? 'L' : 'M'}${p[0]},${p[1]}` : a), '');
      return `<path class="line s${k + 1}" d="${d}"/>${pts.map((p, i) => (p ? `<circle class="dot s${k + 1}" cx="${p[0]}" cy="${p[1]}" r="4">${tip(s, i)}</circle>` : '')).join('')}`;
    }).join('')
    : series.map((s, k) => s.values.map((v, i) => {
      if (!Number.isFinite(v)) return '';
      const w = Math.max(2, (band * 0.8) / series.length - 2), bx = x(i) - (band * 0.8) / 2 + k * (w + 2), top = y(Math.max(v, 0)), bot = y(Math.min(v, 0)), r = Math.min(4, w / 2, bot - top);
      const d = v >= 0 ? `M${bx},${bot}V${top + r}q0,-${r} ${r},-${r}h${w - 2 * r}q${r},0 ${r},${r}V${bot}Z` : `M${bx},${top}V${bot - r}q0,${r} ${r},${r}h${w - 2 * r}q${r},0 ${r},-${r}V${top}Z`;
      return `<path class="bar s${k + 1}" d="${d}">${tip(s, i)}</path>`;
    }).join('')).join('');
  const legend = series.length > 1 ? `<div class="legend">${series.map((s, k) => `<span><i class="s${k + 1}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  const rows = labels.map((l, i) => `<tr><th>${esc(l)}</th>${series.map((s) => `<td>${Number.isFinite(s.values[i]) ? fmt(s.values[i]) : ''}</td>`).join('')}</tr>`).join('');
  const title = esc(c.title ?? series[0].name);
  return `<figure class="viz"><figcaption>${title}</figcaption>${legend}<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}">${grid}<line class="axis" x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}"/>${marks}${xs}</svg>`
    + `<details><summary>Show as a table</summary><div class="tablewrap"><table><tr><th></th>${series.map((s) => `<th>${esc(s.name)}${unit}</th>`).join('')}</tr>${rows}</table></div></details></figure>`;
}

/** One "when: what" per line. */
export const timeline = (src) => `<ol class="timeline">${src.split('\n').filter((l) => l.trim()).slice(0, 100).map((l) => {
  const m = /^\s*([^:]{1,40}?)\s*[:|]\s+(.*)$/.exec(l); return m ? `<li><time>${esc(m[1])}</time>${esc(m[2])}</li>` : `<li>${esc(l.trim())}</li>`;
}).join('')}</ol>`;

/** Markdown pipe rows (header, ---, rows) as a table; cells go through `cell` (inline Markdown). */
export function table(rows, cell) {
  const split = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const [head, , ...body] = rows, th = split(head).map((c) => `<th>${cell(c)}</th>`).join('');
  return `<div class="tablewrap"><table><tr>${th}</tr>${body.slice(0, 200).map((r) => `<tr>${split(r).map((c) => `<td>${cell(c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
}
export const isTable = (lines, i) => /^\s*\|.*\|\s*$/.test(lines[i] ?? '') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '');

const SYM = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Sigma: 'Σ', Phi: 'Φ', Omega: 'Ω', Pi: 'Π' };
const OPS = { times: '×', cdot: '·', div: '÷', pm: '±', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', infty: '∞', sum: '∑', prod: '∏', int: '∫', to: '→', rightarrow: '→', leftarrow: '←', partial: '∂', nabla: '∇', in: '∈', ldots: '…', cdots: '⋯', equiv: '≡', propto: '∝', sin: 'sin', cos: 'cos', tan: 'tan', log: 'log', ln: 'ln', lim: 'lim', exp: 'exp' };

/** A TeX subset (fractions, roots, powers, indices, Greek, common operators) as MathML, which the browser typesets. */
export function math(src, display = false) {
  const s = String(src).slice(0, 2000); let i = 0, depth = 0;
  const atom = () => {
    while (s[i] === ' ') i++;
    const c = s[i];
    if (c === undefined) return '';
    if (c === '{') { i++; if (++depth > 20) return ''; const r = seq('}'); i++; depth--; return `<mrow>${r}</mrow>`; }
    if (c === '\\') {
      const name = /^\\([a-zA-Z]+|.)/.exec(s.slice(i))?.[1] ?? ''; i += name.length + 1;
      if (name === 'frac') return `<mfrac>${atom()}${atom()}</mfrac>`;
      if (name === 'sqrt') return `<msqrt>${atom()}</msqrt>`;
      if (name === 'text' && s[i] === '{') { const e = s.indexOf('}', i), t = s.slice(i + 1, e < 0 ? undefined : e); i = e < 0 ? s.length : e + 1; return `<mtext>${esc(t)}</mtext>`; }
      if (Object.hasOwn(SYM, name)) return `<mi>${SYM[name]}</mi>`;
      return `<mo>${esc(Object.hasOwn(OPS, name) ? OPS[name] : name.length === 1 ? name : `\\${name}`)}</mo>`;
    }
    const n = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (n) { i += n[0].length; return `<mn>${n[0]}</mn>`; }
    i++; return /[a-zA-Z]/.test(c) ? `<mi>${c}</mi>` : `<mo>${esc(c)}</mo>`;
  };
  const seq = (end) => {
    let out = '';
    while (i < s.length && s[i] !== end) {
      const base = atom(); let sub = '', sup = '';
      for (let k = 0; k < 2 && (s[i] === '_' || s[i] === '^'); k++) { const which = s[i++]; if (which === '_') sub = atom(); else sup = atom(); }
      out += sub && sup ? `<msubsup>${base}${sub}${sup}</msubsup>` : sub ? `<msub>${base}${sub}</msub>` : sup ? `<msup>${base}${sup}</msup>` : base;
    }
    return out;
  };
  return `<math${display ? ' display="block"' : ''}><mrow>${seq(undefined)}</mrow></math>`;
}
