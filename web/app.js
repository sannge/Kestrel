// Kestrel's window: chat in the middle, every step it takes on the right, safety and memory on the left.
import { markdown } from './md.js';
import { Voice } from './voice.js';
import { settings } from './settings.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
// The page token comes once, in the open link's #fragment (never sent to a server), and lasts this tab's reloads.
const token = (() => {
  const t = new URLSearchParams(location.hash.slice(1)).get('token');
  if (t) { sessionStorage.setItem('kestrel-token', t); history.replaceState(null, '', '/'); }
  return t ?? sessionStorage.getItem('kestrel-token') ?? '';
})();
const api = async (path, body) => {
  const headers = { 'x-kestrel-token': token };
  const r = await fetch(path, body === undefined ? { headers } : { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Kestrel answered ${r.status}`);
  return j;
};
/** Screen readers hear finished replies, errors and outcomes once, never the stream token by token. */
const announce = (text) => { $('#sr').textContent = ''; requestAnimationFrame(() => ($('#sr').textContent = text)); };
const toast = (text) => { const t = el('button', 'toast', text); t.title = 'Dismiss'; t.onclick = () => t.remove(); $('#toasts').append(t); setTimeout(() => t.matches(':hover, :focus') || t.remove(), 8000); };
const log = $('#log'), input = $('#input'), hello = $('#hello');
const openSettings = () => $('#open-settings').click();
let state = null, bot = null, botText = '', frame = 0, heard = null, restored = false, missed = null, seen = 0;
const steps = new Map();

const scroll = () => { if (log.scrollHeight - log.scrollTop - log.clientHeight < 160) log.scrollTop = log.scrollHeight; };
function say(cls, text) { hello.remove(); const m = el('div', `msg ${cls}`, text); log.append(m); scroll(); return m; }
function sayError(text) {
  const m = say('error', text); announce(text);
  if (/settings/i.test(text)) { const b = el('button', 'ghost', 'Open Settings'); b.type = 'button'; b.onclick = openSettings; m.append(b); }
}
function botBubble() {
  if (bot) return bot;
  hello.remove();
  bot = el('div', 'msg bot');
  const who = el('div', 'who'), body = el('div', 'body typing'), img = el('img');
  img.src = '/icon.svg'; img.alt = ''; who.append(img, state?.brains.find((b) => b.id === state.brain)?.label ?? 'Kestrel');
  bot.append(who, body); log.append(bot); botText = '';
  return bot;
}
const render = () => { cancelAnimationFrame(frame); frame = 0; if (bot) bot.querySelector('.body').innerHTML = markdown(botText); };
function addText(t) {
  botBubble(); botText += t;
  if (!frame) frame = requestAnimationFrame(() => { render(); scroll(); });
}
/** Ends the reply bubble, drawing the last of its text first (a step can arrive before the next frame). */
function endBot(quiet = false) {
  if (!bot) return;
  render(); bot.querySelector('.body').classList.remove('typing');
  if (!botText.trim()) bot.remove(); else if (!quiet) announce(botText);
  bot = null;
}

const summary = (args) => { const v = Object.values(args ?? {}).find((x) => typeof x === 'string') ?? ''; return v.length > 90 ? `${v.slice(0, 90)}…` : v; };
function step(e) {
  const li = el('li', 'run'), top = el('div', 'top');
  top.append(el('span', 'name', e.name), el('span', `lvl ${e.level}`, e.level === 'ask' ? 'needs you' : e.level));
  li.append(top, el('div', 'arg', summary(e.args)));
  if (e.reason) li.title = e.reason;
  $('#activity').prepend(li); steps.set(e.id, li);
}
function stepDone(e) {
  const li = steps.get(e.id) ?? el('li'); li.classList.remove('run'); if (!e.ok) li.classList.add('fail');
  const d = el('details'), s = el('summary', '', e.ok ? 'Result' : 'Why it stopped'), pre = el('pre', '', e.text);
  d.append(s, pre); li.append(d);
}
const settle = (card, text) => { card.classList.add('done'); card.append(el('div', 'muted small', text)); };
function approval({ id, key, tool, args, reason }) {
  if (document.getElementById(`ask-${id}`)) return;
  endBot();
  const card = Object.assign(el('div', 'ask'), { id: `ask-${id}` }), row = el('div', 'row'), yes = el('button', 'primary', 'Allow once'), no = el('button', 'ghost', 'Don’t allow');
  card.append(el('h2', '', reason || `Kestrel wants to use ${tool}`), el('div', 'muted small', tool), el('pre', '', JSON.stringify(args, null, 2)), row);
  row.append(yes, no);
  const answer = async (ok) => {
    yes.disabled = no.disabled = true;
    const text = await api('/api/approve', { id, key, yes: ok }).then(() => (ok ? 'Allowed once.' : 'Not allowed.'), () => 'This request had expired, so nothing ran.');
    settle(card, text); announce(text); input.focus();
  };
  yes.onclick = () => answer(true); no.onclick = () => answer(false);
  hello.remove(); log.append(card); scroll(); yes.focus({ preventScroll: true }); announce(`Kestrel needs your yes: ${card.firstChild.textContent}`);
}
function shield(t = state?.taint) {
  const box = $('#shield'); box.replaceChildren(); // worst first, so a narrow window keeps the one that matters
  if (t?.untrusted.length) box.append(el('span', 'pill bad', `Text from ${t.untrusted[0]} is here: every action asks first`));
  if (t?.private.length) box.append(el('span', 'pill warn', 'Your data is in this chat: sending anything out asks first'));
  if (!t?.private.length && !t?.untrusted.length) box.append(el('span', 'pill ok', 'Clean chat: safe steps run straight away'));
}
/** `pending`: approvals the server still waits on (a voice tool's runs with no turn), which stay open. */
function busy(on, pending = []) {
  if (state) state.running = on;
  $('#send').classList.toggle('hidden', on); $('#stop').classList.toggle('hidden', !on);
  if (!on) { endBot(); for (const c of log.querySelectorAll('.ask:not(.done)')) if (!pending.some((r) => c.id === `ask-${r.id}`)) settle(c, 'Expired: the task ended before an answer.'); }
}

function onEvent(e) {
  if (missed) return void missed.push(e); // connecting: these come after the chat so far (see drain)
  if (e.type === 'text') addText(e.text);
  else if (e.type === 'tool') { endBot(); step(e); }
  else if (e.type === 'tool-result') stepDone(e);
  else if (e.type === 'approval') approval(e.request);
  else if (e.type === 'taint') shield(e);
  else if (e.type === 'status') { endBot(); say('status', e.text); }
  else if (e.type === 'error') { endBot(); sayError(e.message); }
  else if (e.type === 'login') onLogin(e);
  else if (e.type === 'talk') { if (!voice.on) vbtn.click(); }
  else if (e.type === 'listen') { vbtn.classList.toggle('on', e.on); announce(e.on ? 'Listening' : 'Stopped listening'); }
  else if (e.type === 'heard') { heard ??= say('user', ''); heard.textContent = e.text; if (e.final) { if (!e.text) heard.remove(); heard = null; } }
  else if (e.type === 'turn') { busy(e.running); if (e.brain) $('#brain-label').textContent = e.brain; }
}

/** After a restart (or a reload), the chat so far comes back as it was. */
async function restore() {
  restored = true; if (log.querySelector('.msg, .ask')) return false;
  const h = await api('/api/history').catch(() => null); if (!h) return false;
  seen = h.texts; h.lines.forEach((l, k) => { if (l.who === 'user') say('user', l.text); else { botBubble(); botText = l.text; if (state?.running && k === h.lines.length - 1) render(); else endBot(true); } }); // a reply still going stays open
  log.scrollTop = log.scrollHeight; return true;
}
/** Events that came while connecting, after the chat so far; text the history already holds is skipped, newer text is not. */
function drain(shown) { const m = missed ?? []; missed = null; for (const e of m) if (!shown || e.type !== 'text' || e.n > seen) onEvent(e); }
async function refresh() {
  state = await api('/api/state');
  const shown = !restored && await restore();
  $('#brain-label').textContent = state.brains.find((b) => b.id === state.brain)?.label ?? '';
  $('#mode-badge').hidden = state.settings.mode !== 'allow'; // never asking should never be invisible
  shield(); busy(state.running, state.approvals);
  for (const r of state.approvals) approval(r); // a reload keeps what waits for you
  drain(shown); // after the snapshot above, so a newer turn or approval wins
  $('#audit').textContent = state.audit.ok ? `Audit log: ${state.audit.lines} entries, unbroken` : `Audit log was changed at entry ${state.audit.brokenAt}`;
  $('#audit').classList.toggle('bad', !state.audit.ok);
  $('#k-anthropic').textContent = state.keys.anthropic ? 'saved' : ''; $('#k-gemini').textContent = state.keys.gemini ? 'saved' : '';
  const all = await api('/api/accounts', {}).catch(() => null); // first run: say what to do before the first message fails
  $('#connect').classList.toggle('hidden', !all || !!(state.brain === 'api' ? state.keys.anthropic : all[state.brain]?.connected));
}

async function send(text) {
  text = text.trim(); if (!text || state?.running) return;
  if (state) state.running = true; // a second click before the turn event would only get a 409
  const m = say('user', text); input.value = ''; input.style.height = '';
  try { await api('/api/send', { text }); } catch (e) { if (state) state.running = false; m.remove(); input.value = text; sayError(e.message); }
}
$('#composer').onsubmit = (ev) => { ev.preventDefault(); send(input.value); };
input.onkeydown = (ev) => {
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); send(input.value); }
  if (ev.key === 'Escape' && state?.running) stop();
};
input.oninput = () => { input.style.height = ''; input.style.height = `${Math.min(input.scrollHeight, 220)}px`; };
const stop = () => { if (voice.on) voice.stop(); return api('/api/stop', {}).then(() => { say('status', 'Stopped.'); input.focus(); }, (e) => sayError(e.message)); }; // Stop also ends voice mode's tools on the server
$('#stop').onclick = stop;
$('#new').onclick = async () => {
  if (log.querySelector('.msg, .ask') && !confirm('Start a new chat? This one will be cleared.')) return;
  if (voice.on) voice.stop(); // a new chat starts with nothing from the old one, voice included
  try { await api('/api/new', {}); } catch (e) { return sayError(e.message); }
  log.replaceChildren(hello); $('#activity').replaceChildren(); steps.clear(); bot = null; botText = ''; heard = null; input.focus();
};
$('#connect button').onclick = openSettings;
for (const r of document.querySelectorAll('[data-rail]')) r.onclick = () => { const on = $(`.rail.${r.dataset.rail}`).classList.toggle('open'); r.setAttribute('aria-expanded', on); };

for (const s of ['What’s taking up space in my Downloads folder?', 'Summarise the newest file in my Documents', 'Remember that I prefer morning meetings', 'What do my notes say about my goals?']) {
  const b = el('button', '', s); b.type = 'button'; b.onclick = () => send(s); $('#starters').append(b);
}

$('#mem-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const q = $('#mem-q').value.trim(), ol = $('#mem-hits'); if (!q) return;
  ol.ariaBusy = 'true'; ol.replaceChildren(el('li', 'muted', 'Searching…'));
  try {
    const hits = await api(`/api/memory?q=${encodeURIComponent(q)}`);
    ol.replaceChildren(...(hits.length ? hits.map((h) => { const li = el('li'); li.append(el('b', '', `${h.path} › ${h.heading}`), h.text.slice(0, 220)); return li; }) : [el('li', 'muted', 'No notes match that.')]));
    announce(`${hits.length} note${hits.length === 1 ? '' : 's'} found`);
  } catch (e) { ol.replaceChildren(el('li', 'bad', `Search failed: ${e.message}`)); }
  ol.ariaBusy = 'false';
};

// The guide is one Markdown file, shown here and linked from the README; each topic is a section you open.
const guide = async () => {
  const body = $('#guide-body');
  if (!body.childElementCount) {
    const [intro, ...parts] = (await (await fetch('/guide.md')).text()).split(/^## /m);
    body.innerHTML = markdown(intro);
    for (const p of parts) { const [h, ...rest] = p.split('\n'), d = el('details'); d.append(el('summary', '', h)); d.insertAdjacentHTML('beforeend', markdown(rest.join('\n'))); body.append(d); }
  }
  $('#guide').showModal();
};
$('#open-guide').onclick = $('#hello-guide').onclick = () => guide().catch((e) => toast(`Couldn't open the guide: ${e.message}`));

const onLogin = settings({ $, el, api, toast, getState: () => state, refresh });

const theme = () => document.documentElement.dataset.theme = localStorage.getItem('theme') ?? '';
$('#theme').onclick = () => { const dark = matchMedia('(prefers-color-scheme: dark)').matches, cur = localStorage.getItem('theme') || (dark ? 'dark' : 'light'); localStorage.setItem('theme', cur === 'dark' ? 'light' : 'dark'); theme(); };
theme();

const vbtn = $('#voice'), VOICE = { connecting: 'Connecting…', listening: 'Listening', working: 'Working…' };
const voice = new Voice({
  api,
  onState: (s, msg) => {
    const on = s !== 'off' && s !== 'error';
    vbtn.classList.toggle('on', on); vbtn.classList.toggle('busy', s === 'connecting' || s === 'working');
    vbtn.setAttribute('aria-pressed', on); vbtn.ariaLabel = vbtn.title = on ? `Stop voice mode (${VOICE[s] ?? s})` : 'Start voice mode';
    if (VOICE[s]) announce(`Voice: ${VOICE[s]}`);
    if (s === 'error') sayError(msg);
  },
  onLevel: (v) => vbtn.style.setProperty('--level', String(Math.min(1, v * 3))),
  onHeard: (t) => { heard ??= say('user', ''); heard.textContent += t; },
  onSaid: (t) => { heard = null; addText(t); },
  onTurnEnd: () => { heard = null; endBot(); },
});
// The chosen brain listening through this computer, or Gemini Live when that's picked (or there's no helper).
vbtn.onclick = () => (state?.localTalk && state.settings.talk !== 'live' ? api('/api/talk', {}).catch((e) => sayError(e.message)) : voice.on ? voice.stop() : voice.start().catch((e) => { voice.stop(); sayError(e.message); }));

const events = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
events.onmessage = (m) => onEvent(JSON.parse(m.data));
let opened = false;
events.onopen = () => { // first open and every reconnect: catch up on what was missed, text streamed in the gap included
  if (opened) { log.replaceChildren(hello); bot = null; botText = ''; heard = null; restored = false; }
  opened = true; missed = []; refresh().catch((e) => { drain(false); sayError(e.message); });
};
// A restarted Kestrel answers 403 to this window's old session, and EventSource then gives up for good (readyState 2).
events.onerror = () => { if (events.readyState === 2) { endBot(); sayError('Lost Kestrel. Reopen it from its icon.'); } };
