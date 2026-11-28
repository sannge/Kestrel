// Kestrel's window: chat in the middle, every step it takes on the right, safety and memory on the left.
import { markdown } from './md.js';
import { Voice } from './voice.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const api = async (path, body) => {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Kestrel answered ${r.status}`);
  return j;
};
const toast = (text) => { const t = el('div', 'toast', text); $('#toasts').append(t); setTimeout(() => t.remove(), 5000); };
const log = $('#log'), input = $('#input');
let state = null, bot = null, botText = '', frame = 0, heard = null;
const steps = new Map();

const scroll = () => { if (log.scrollHeight - log.scrollTop - log.clientHeight < 160) log.scrollTop = log.scrollHeight; };
function say(cls, text) { $('#hello')?.remove(); const m = el('div', `msg ${cls}`, text); log.append(m); scroll(); return m; }
function botBubble() {
  if (bot) return bot;
  $('#hello')?.remove();
  bot = el('div', 'msg bot');
  const who = el('div', 'who'), body = el('div', 'body typing'), img = el('img');
  img.src = '/icon.svg'; img.alt = ''; who.append(img, state?.brains.find((b) => b.id === state.brain)?.label ?? 'Kestrel');
  bot.append(who, body); log.append(bot); botText = '';
  return bot;
}
function addText(t) {
  botBubble(); botText += t;
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; bot.querySelector('.body').innerHTML = markdown(botText); scroll(); });
}
function endBot() { bot?.querySelector('.body').classList.remove('typing'); if (bot && !botText.trim()) bot.remove(); bot = null; }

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
function approval({ id, key, tool, args, reason }) {
  endBot();
  const card = el('div', 'ask'), row = el('div', 'row'), yes = el('button', 'primary', 'Allow once'), no = el('button', 'ghost', 'Don’t allow');
  card.append(el('h3', '', reason || `Kestrel wants to use ${tool}`), el('div', 'muted small', tool), el('pre', '', JSON.stringify(args, null, 2)), row);
  row.append(yes, no);
  const answer = (ok) => api('/api/approve', { id, key, yes: ok }).catch(() => toast('That request had already expired.')).finally(() => { card.classList.add('done'); card.append(el('div', 'muted small', ok ? 'Allowed once.' : 'Not allowed.')); });
  yes.onclick = () => answer(true); no.onclick = () => answer(false);
  $('#hello')?.remove(); log.append(card); scroll(); yes.focus({ preventScroll: true });
}
function shield(t = state?.taint) {
  const box = $('#shield'); box.replaceChildren();
  if (!t?.private.length && !t?.untrusted.length) box.append(el('span', 'pill ok', 'Clean chat: safe steps run straight away'));
  if (t?.private.length) box.append(el('span', 'pill warn', 'Your data is in this chat: sending anything out asks first'));
  if (t?.untrusted.length) box.append(el('span', 'pill bad', `Text from ${t.untrusted[0]} is here: every action asks first`));
}
function busy(on) { $('#send').classList.toggle('hidden', on); $('#stop').classList.toggle('hidden', !on); if (!on) endBot(); }

function onEvent(e) {
  if (e.type === 'text') addText(e.text);
  else if (e.type === 'tool') { endBot(); step(e); }
  else if (e.type === 'tool-result') stepDone(e);
  else if (e.type === 'approval') approval(e.request);
  else if (e.type === 'taint') shield(e);
  else if (e.type === 'status') { endBot(); say('status', e.text); }
  else if (e.type === 'error') { endBot(); say('status', e.message); }
  else if (e.type === 'turn') { busy(e.running); $('#brain-label').textContent = e.brain; }
}

async function refresh() {
  state = await api('/api/state');
  const nav = $('#brains'); nav.replaceChildren();
  for (const b of state.brains) {
    const btn = el('button'); btn.append(b.label, el('small', '', b.note)); btn.setAttribute('aria-pressed', String(b.id === state.brain));
    btn.onclick = async () => { await api('/api/brain', { id: b.id }).catch((e) => toast(e.message)); refresh(); };
    nav.append(btn);
  }
  shield(); busy(state.running);
  $('#audit').textContent = state.audit.ok ? `Audit log: ${state.audit.lines} entries, unbroken` : `Audit log was changed at entry ${state.audit.brokenAt}`;
  $('#k-anthropic').textContent = state.keys.anthropic ? 'saved' : ''; $('#k-gemini').textContent = state.keys.gemini ? 'saved' : '';
}

async function send(text) {
  text = text.trim(); if (!text) return;
  say('user', text); input.value = ''; input.style.height = '';
  try { await api('/api/send', { text }); } catch (e) { say('status', e.message); }
}
$('#composer').onsubmit = (ev) => { ev.preventDefault(); send(input.value); };
input.onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); send(input.value); } };
input.oninput = () => { input.style.height = ''; input.style.height = `${Math.min(input.scrollHeight, 220)}px`; };
$('#stop').onclick = () => api('/api/stop', {});
document.onkeydown = (ev) => { if (ev.key === 'Escape' && state?.running) api('/api/stop', {}); };
$('#new').onclick = async () => { await api('/api/new', {}); log.replaceChildren(); $('#activity').replaceChildren(); steps.clear(); bot = null; };

for (const s of ['What’s taking up space in my Downloads folder?', 'Summarise the newest file in my Documents', 'Remember that I prefer morning meetings', 'What do my notes say about my goals?']) {
  const b = el('button', '', s); b.onclick = () => send(s); $('#starters').append(b);
}

$('#mem-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const hits = await api(`/api/memory?q=${encodeURIComponent($('#mem-q').value)}`).catch((e) => (toast(e.message), []));
  const ol = $('#mem-hits'); ol.replaceChildren(...(hits.length ? hits : [{ heading: 'Nothing found', text: '' }]).map((h) => { const li = el('li'); li.append(el('b', '', h.path ? `${h.path} › ${h.heading}` : h.heading), h.text.slice(0, 220)); return li; }));
};

const dlg = $('#settings'), form = $('#settings-form');
$('#open-settings').onclick = () => { form.notesDir.value = state.settings.notesDir; form.model.value = state.settings.model ?? ''; form.anthropic.value = form.gemini.value = ''; dlg.showModal(); };
dlg.onclose = async () => {
  if (dlg.returnValue !== 'save') return;
  try {
    await api('/api/settings', { notesDir: form.notesDir.value.trim(), model: form.model.value.trim() || undefined });
    if (form.anthropic.value) await api('/api/key', { name: 'anthropic_api_key', value: form.anthropic.value });
    if (form.gemini.value) await api('/api/key', { name: 'gemini_api_key', value: form.gemini.value });
    toast('Saved.'); refresh();
  } catch (e) { toast(e.message); }
};

const theme = () => document.documentElement.dataset.theme = localStorage.getItem('theme') ?? '';
$('#theme').onclick = () => { const dark = matchMedia('(prefers-color-scheme: dark)').matches, cur = localStorage.getItem('theme') || (dark ? 'dark' : 'light'); localStorage.setItem('theme', cur === 'dark' ? 'light' : 'dark'); theme(); };
theme();

const vbtn = $('#voice');
const voice = new Voice({
  api,
  onState: (s, msg) => { vbtn.classList.toggle('on', s !== 'off' && s !== 'error'); vbtn.classList.toggle('busy', s === 'connecting' || s === 'working'); if (s === 'error') toast(msg); },
  onLevel: (v) => vbtn.style.setProperty('--level', String(Math.min(1, v * 3))),
  onHeard: (t) => { heard ??= say('user', ''); heard.textContent += t; },
  onSaid: (t) => { heard = null; addText(t); },
  onTurnEnd: () => { heard = null; endBot(); },
});
vbtn.onclick = () => (voice.on ? voice.stop() : voice.start().catch((e) => { voice.stop(); toast(e.message); }));

new EventSource('/api/events').onmessage = (m) => onEvent(JSON.parse(m.data));
refresh().catch((e) => toast(e.message));
