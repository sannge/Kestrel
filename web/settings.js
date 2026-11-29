// Settings: connect the Claude and ChatGPT subscriptions with each provider's own sign-in, save keys to the
// system keychain (never shown again), pick the embedding model, and test each connection. No terminal needed.
const ACCOUNTS = [{ id: 'claude', name: 'Claude subscription' }, { id: 'chatgpt', name: 'ChatGPT subscription' }];

export function settings({ $, el, api, toast, getState, refresh }) {
  const dlg = $('#settings'), form = $('#settings-form'), rows = new Map();
  const button = (text, act, cls = 'ghost') => Object.assign(el('button', cls, text), { type: 'button', onclick: () => act() });
  const pill = (r, { connected, detail }) => { r.status.className = `pill ${connected ? 'ok' : 'warn'}`; r.status.textContent = detail; r.signin.hidden = connected; r.signout.hidden = !connected; };
  const test = async (id, out) => {
    out.textContent = 'Testing… this can take up to a minute.';
    const r = await api('/api/accounts/test', { id }).catch((e) => ({ ok: false, text: e.message }));
    out.textContent = r.text; out.className = `small ${r.ok ? 'good' : r.ok === null ? 'muted' : 'bad'}`;
  };

  for (const a of ACCOUNTS) {
    const r = { box: el('div', 'conn'), status: el('span', 'pill', 'Checking…'), msg: Object.assign(el('div', 'small muted'), { role: 'status' }), login: el('div', 'row hidden') };
    const code = Object.assign(el('input'), { placeholder: 'Paste the code from the sign-in page', autocomplete: 'off', ariaLabel: `Sign-in code for ${a.name}` });
    r.signin = button('Sign in', () => api('/api/accounts/login', { id: a.id }).catch((e) => toast(e.message)), 'primary');
    r.signout = button('Sign out', async () => pill(r, (await api('/api/accounts/logout', { id: a.id }))[a.id]));
    r.open = button('Open sign-in page', () => api('/api/accounts/open', { id: a.id }));
    const submit = button('Submit code', () => { api('/api/accounts/code', { id: a.id, code: code.value }).catch((e) => (r.msg.textContent = e.message)); code.value = ''; });
    code.onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); submit.click(); } };
    r.code = el('div', 'row hidden'); r.code.append(code, submit);
    r.login.append(r.open, button('Cancel', () => api('/api/accounts/cancel', { id: a.id })));
    const head = el('div', 'row'), acts = el('div', 'row');
    head.append(el('b', '', a.name), r.status);
    acts.append(r.signin, Object.assign(button('Test', () => test(a.id, r.msg)), { ariaLabel: `Test ${a.name}` }), r.signout);
    r.box.append(head, acts, r.login, r.code, r.msg); $('#conns').append(r.box); rows.set(a.id, r);
  }
  $('#gemini-test').onclick = async () => {
    if (form.gemini.value) {
      try { await api('/api/key', { name: 'gemini_api_key', value: form.gemini.value }); } catch (e) { return Object.assign($('#gemini-msg'), { textContent: e.message, className: 'small bad' }); }
      form.gemini.value = ''; $('#k-gemini').textContent = 'saved';
    }
    test('gemini', $('#gemini-msg'));
  };
  $('#settings-close').onclick = () => dlg.close();

  const embedShown = () => $('#embed-endpoint').classList.toggle('hidden', form.embedKind.value !== 'endpoint');
  form.embedKind.onchange = embedShown;
  const embed = () => ({ kind: form.embedKind.value, url: form.embedUrl.value.trim(), model: form.embedModel.value.trim(), dim: Number(form.embedDim.value) });
  $('#embed-test').onclick = async () => {
    $('#embed-msg').textContent = 'Testing…';
    const r = await api('/api/accounts/embed-test', { embed: embed() }).catch((e) => ({ ok: false, text: e.message }));
    $('#embed-msg').textContent = r.text; $('#embed-msg').className = `small ${r.ok ? 'good' : 'bad'}`;
  };

  const localShown = () => { for (const id of ['#local-set', '#local-row']) $(id).classList.toggle('hidden', form.brain.value !== 'local'); };
  form.brain.addEventListener('change', localShown);
  const local = () => ({ url: form.localUrl.value.trim() || 'http://127.0.0.1:11434/v1', model: form.localModel.value.trim() || 'qwen3' });
  $('#local-test').onclick = async () => {
    $('#local-msg').textContent = 'Testing…';
    const r = await api('/api/accounts/local-test', { local: local() }).catch((e) => ({ ok: false, text: e.message }));
    $('#local-msg').textContent = r.text; $('#local-msg').className = `small ${r.ok ? 'good' : 'bad'}`;
  };

  const servers = (st) => $('#servers').replaceChildren(...(st.servers?.status ?? []).map((v) => {
    const row = el('div', 'row'); row.append(el('b', '', v.name), el('span', `pill ${v.ok ? 'ok' : 'warn'}`, v.ok ? `${v.tools} tools` : v.error)); return row;
  }), ...(st.servers?.status?.length ? [] : [el('div', 'small muted', 'None yet.')]));
  const serversMsg = (t, cls = 'muted') => Object.assign($('#servers-msg'), { textContent: t, className: `small ${cls}` });
  $('#servers-edit').onclick = () => api('/api/servers/edit', {}).then(() => serversMsg('Opened mcp.json. Save it, then press Reconnect.')).catch((e) => serversMsg(e.message, 'bad'));
  $('#servers-reload').onclick = async () => { serversMsg('Connecting…'); try { const st = await api('/api/servers', {}); servers(st); serversMsg('Done.', 'good'); } catch (e) { serversMsg(e.message, 'bad'); } };
  $('#mcp-key-save').onclick = async () => {
    const name = form.mcpKeyName.value.trim().toLowerCase();
    try { await api('/api/key', { name: `mcp_${name}`, value: form.mcpKey.value }); form.mcpKey.value = ''; serversMsg(`Saved. Write "keychain:${name}" in mcp.json.`, 'good'); } catch (e) { serversMsg(e.message, 'bad'); }
  };

  // Screen: on a Mac, Screen Recording (to look) and Accessibility (to click and type) are turned on in System Settings.
  const PERMS = [{ what: 'screen', name: 'Screen Recording', why: 'to look at your screen' }, { what: 'control', name: 'Accessibility', why: 'to click and type for you' }];
  const screen = (r) => {
    const box = $('#screen-perms'), a = r?.access;
    form.buddy.checked = r?.buddy ?? true; form.openAtLogin.checked = !!r?.openAtLogin;
    for (const f of [form.buddy, form.openAtLogin]) f.closest('label').hidden = !a;
    if (!a) return box.replaceChildren(el('div', 'small muted', 'Screen control isn’t installed on this computer. Reinstall Kestrel to add it.'));
    for (const k of document.querySelectorAll('kbd.alt')) k.textContent = a.platform === 'mac' ? 'Option' : 'Alt'; $('#tray-name').textContent = a.platform === 'mac' ? 'menu bar' : 'notification area';
    if (a.platform !== 'mac') return box.replaceChildren(el('div', 'small good', 'Ready. Windows needs no extra permission.'));
    box.replaceChildren(...PERMS.map((p) => {
      const row = el('div', 'row'), on = a[p.what];
      row.append(el('b', '', p.name), el('span', 'small muted', p.why), el('span', `pill ${on ? 'ok' : 'warn'}`, on ? 'On' : 'Off'));
      if (!on) row.append(button('Allow', async () => { screen({ ...r, access: (await api('/api/screen/allow', { what: p.what }).catch((e) => (toast(e.message), r))).access }); toast(`Turn on Kestrel in System Settings > Privacy & Security > ${p.name}, then come back.`); }, 'primary'));
      return row;
    }));
  };

const NOTES = { auto: $('#mode-note').textContent, ask: 'Every step that changes, runs or sends something asks you first.', readonly: 'Kestrel reads, searches and looks, and refuses anything that would change something.', allow: 'Nothing asks. Only the hard blocks (admin rights, disks, keys, password apps) still stop a step. Every step is logged and changed files are backed up.' };
const modeNote = () => { $('#mode-note').textContent = NOTES[form.mode.value]; };
form.mode.onchange = modeNote;
  $('#open-settings').onclick = async () => {
    const s = getState();
    form.brain.value = s.brain; form.notesDir.value = s.settings.notesDir; form.model.value = s.settings.model ?? ''; form.anthropic.value = form.gemini.value = form.embedKey.value = '';
    const e = s.settings.embed ?? { kind: 'builtin' };
    form.embedKind.value = e.kind; form.embedUrl.value = e.url ?? 'http://127.0.0.1:11434/v1'; form.embedModel.value = e.model ?? 'nomic-embed-text'; form.embedDim.value = e.dim ?? 768;
    $('#embed-note').textContent = e.kind === 'builtin' && !s.builtinEmbed ? 'The built-in model is not installed yet, so basic search is used.' : `In use: ${s.embedder}`;
    form.localUrl.value = s.settings.local?.url ?? ''; form.localModel.value = s.settings.local?.model ?? ''; localShown();
    form.mode.value = s.settings.mode ?? 'auto'; modeNote(); form.talk.value = s.settings.talk ?? 'local'; form.wake.checked = !!s.settings.wake; form.autoUpdate.checked = s.settings.autoUpdate ?? true; $('#version').textContent = s.version; $('#update-set').hidden = !s.updates; $('#voice-set').hidden = !s.localTalk;
    embedShown(); servers(s); $('#settings-err').textContent = ''; dlg.showModal();
    const all = await api('/api/accounts', {}).catch(() => null);
    if (all) { for (const [id, r] of rows) pill(r, all[id]); $('#k-gemini').textContent = all.gemini.connected ? 'saved' : ''; }
    screen(await fetch('/api/screen').then((x) => x.json()).catch(() => null));
  };
  // Save runs the saves first and closes only when they worked, so a failure keeps what was typed on screen.
  $('#settings-save').onclick = async () => {
    const err = $('#settings-err'); err.textContent = '';
    try {
      // Allow everything is opt-in: say plainly what it means each time it's turned on.
      if (form.mode.value === 'allow' && getState().settings.mode !== 'allow' && !confirm('Allow everything means Kestrel never asks: it can delete, install, send messages and pay without you. Hard blocks still hold, changed files are backed up, every step is in the log, and Stop or Ctrl+Alt+Esc halts it. Turn it on?')) return;
      if (form.brain.value !== getState().brain) await api('/api/brain', { id: form.brain.value });
      if (form.embedKey.value) await api('/api/key', { name: 'embed_api_key', value: form.embedKey.value });
      await api('/api/settings', { mode: form.mode.value, notesDir: form.notesDir.value.trim(), model: form.model.value.trim() || null, embed: embed(), ...(form.brain.value === 'local' ? { local: local() } : {}), buddy: form.buddy.checked, talk: form.talk.value, wake: form.wake.checked, autoUpdate: form.autoUpdate.checked, ...(form.openAtLogin.closest('label').hidden ? {} : { openAtLogin: form.openAtLogin.checked }) });
      if (form.anthropic.value) await api('/api/key', { name: 'anthropic_api_key', value: form.anthropic.value });
      if (form.gemini.value) await api('/api/key', { name: 'gemini_api_key', value: form.gemini.value });
      dlg.close(); toast('Saved.'); refresh();
    } catch (e) { err.textContent = `Not saved: ${e.message}`; }
  };

  /** Progress from a sign-in started above. */
  return function onLogin({ id, state, text }) {
    const r = rows.get(id); if (!r) return;
    r.login.classList.toggle('hidden', state === 'done' || state === 'failed');
    if (state === 'code') r.code.classList.remove('hidden');
    if (state === 'done' || state === 'failed') r.code.classList.add('hidden');
    r.msg.className = `small ${state === 'failed' ? 'bad' : state === 'done' ? 'good' : 'muted'}`;
    r.msg.textContent = { started: 'Starting sign-in…', open: 'Finish signing in in your browser. If it didn’t open, use the button.', code: 'If the page shows a code, paste it here.', done: 'Signed in.', failed: `Sign-in stopped: ${text ?? ''}` }[state];
    if (state === 'done') api('/api/accounts', {}).then((all) => pill(r, all[id])).catch(() => {});
  };
}
