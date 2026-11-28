// Visual cards in chat: drawn from the brain's plain data, so nothing it writes can become live HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error plain browser modules, no types
import { markdown } from '../web/md.js';
// @ts-expect-error plain browser modules, no types
import { chart, math } from '../web/viz.js';

const EVIL = '<img src=x onerror=alert(1)>';

test('a chart block becomes an SVG with a legend, tooltips and a table view, and escapes every name', () => {
  const html = markdown('```chart\n' + JSON.stringify({ type: 'bar', title: EVIL, labels: ['Q1', EVIL], series: [{ name: 'A', values: [3, -2] }, { name: EVIL, values: [1, 4] }] }) + '\n```');
  assert.match(html, /<svg[^>]*role="img"/);
  assert.match(html, /class="legend"/);
  assert.match(html, /<title>Q1 · A: 3<\/title>/);
  assert.match(html, /Show as a table/);
  assert.doesNotMatch(html, /<img/);
  assert.equal(chart('{not json'), null);
  assert.match(markdown('```chart\n{"labels":[]}\n```'), /<pre>/); // nothing to draw: shown as text
});

test('a line chart skips gaps and a single series has no legend', () => {
  const html = chart(JSON.stringify({ type: 'line', labels: ['a', 'b', 'c'], series: [{ name: 'x', values: [1, null, 3] }] }));
  assert.equal((html.match(/<circle/g) ?? []).length, 2);
  assert.doesNotMatch(html, /class="legend"/);
});

test('tables, timelines and maths are drawn and escaped; money is not maths', () => {
  const t = markdown(`| Name | Cost |\n|---|---|\n| ${EVIL} | **5** |`);
  assert.match(t, /<table>.*<th>Name<\/th>.*<strong>5<\/strong>/s);
  assert.doesNotMatch(t, /<img/);
  const tl = markdown('```timeline\nMon: start\nTue: ' + EVIL + '\n```');
  assert.match(tl, /<ol class="timeline"><li><time>Mon<\/time>start<\/li>/);
  assert.doesNotMatch(tl, /<img/);
  assert.match(markdown('Area is $\\pi r^2$ here'), /<math><mrow><mi>π<\/mi><msup><mi>r<\/mi><mn>2<\/mn><\/msup><\/mrow><\/math>/);
  assert.doesNotMatch(markdown('It costs $5 and $10 now'), /<math/);
  assert.match(markdown('$$\n\\frac{a}{b}\n$$'), /<math display="block">.*<mfrac>/s);
  assert.doesNotMatch(math('\\text{' + EVIL + '}'), /<img/);
  assert.doesNotMatch(math('{'.repeat(50) + EVIL), /<img/);
});
