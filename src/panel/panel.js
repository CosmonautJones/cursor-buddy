// Control panel: live status, settings and recent conversation. Talks to main via window.buddy.
const $ = id => document.getElementById(id);
const HOTKEYS = { 'ctrl-alt': 'Ctrl+Alt', 'right-alt': 'Right Alt', 'ctrl-space': 'Ctrl+Space' };
const VOICE_NAMES = { af_heart: 'Heart', af_bella: 'Bella', am_michael: 'Michael', am_fenrir: 'Fenrir', bf_emma: 'Emma', bm_george: 'George' };
let settings = {}, status = {};

function fillSelect(sel, items, value, label = x => x) {
  const list = items.includes(value) ? items : [value, ...items];
  const key = list.join('|');
  if (sel.dataset.key !== key) {
    sel.dataset.key = key;
    sel.replaceChildren(...list.map(v => new Option(label(v), v)));
  }
  sel.value = value;
}

const speech = (name) => {
  const s = status[name];
  if (s === 'downloading') return [`downloading ${status[`${name}Pct`]}%`, ''];
  if (s === 'ready') return [`ready${status.device ? ` (${status.device})` : ''}`, 'ok'];
  return [s || 'loading', s === 'error' ? 'bad' : ''];
};
const CODEX = { ready: 'ready', starting: 'starting…', restarting: 'reconnecting…', 'signed-out': 'signed out', 'not-installed': 'not installed', error: 'error' };

function renderStatus() {
  const set = (id, [text, cls]) => { $(id).textContent = text; $(id).className = `val ${cls}`; };
  set('st-codex', [status.codex === 'ready' ? `ready (${status.codexDetail})` : CODEX[status.codex] || status.codex,
    status.codex === 'ready' ? 'ok' : ['signed-out', 'not-installed', 'error'].includes(status.codex) ? 'bad' : '']);
  set('st-stt', speech('stt'));
  set('st-tts', speech('tts'));
  $('usage-row').hidden = !status.usage;
  $('st-usage').textContent = status.usage || '';
  const waiting = [status.codex !== 'ready' && 'Codex', status.stt !== 'ready' && 'ears', status.tts !== 'ready' && 'voice'].filter(Boolean);
  $('headline').textContent = waiting.length ? `Warming up: ${waiting.join(', ')}…` : `Hold ${HOTKEYS[settings.hotkey] || 'Ctrl+Alt'} and talk`;
  fillSelect($('model'), status.models || [], settings.model);
  fillSelect($('voice'), status.voices || [], settings.voice, v => VOICE_NAMES[v] ? `${VOICE_NAMES[v]} (${v})` : v);
}

function renderSettings() {
  for (const k of ['fast', 'captions', 'alwaysShow', 'launchAtLogin', 'actions']) $(k).checked = !!settings[k];
  $('speed').value = settings.speed;
  $('speed-val').textContent = `${Number(settings.speed).toFixed(2)}x`;
  for (const r of document.querySelectorAll('input[name=hotkey]')) r.checked = r.value === settings.hotkey;
  renderStatus();
}

function renderHistory(items) {
  const recent = items.slice(-20).reverse();
  const li = (u, b) => { const el = document.createElement('li'); el.innerHTML = '<div class="u"></div><div class="b"></div>'; el.firstChild.textContent = u; el.lastChild.textContent = b; return el; };
  $('history').replaceChildren(...(recent.length ? recent.map(h => li(`you: ${h.user}`, h.assistant)) : [Object.assign(document.createElement('li'), { className: 'empty', textContent: 'Nothing yet.' })]));
}

const save = patch => buddy.invoke('settings:set', patch).then(s => { settings = s; renderSettings(); });
$('model').onchange = e => save({ model: e.target.value });
$('voice').onchange = e => save({ voice: e.target.value });
$('speed').oninput = e => { $('speed-val').textContent = `${Number(e.target.value).toFixed(2)}x`; };
$('speed').onchange = e => save({ speed: Number(e.target.value) });
for (const k of ['fast', 'captions', 'alwaysShow', 'launchAtLogin', 'actions']) $(k).onchange = e => save({ [k]: e.target.checked });
for (const r of document.querySelectorAll('input[name=hotkey]')) r.onchange = e => save({ hotkey: e.target.value });
$('preview').onclick = async () => {
  $('preview').disabled = true; $('preview').textContent = 'Speaking…';
  const r = await buddy.invoke('voice:preview').catch(err => ({ error: err.message }));
  $('preview').disabled = false; $('preview').textContent = r?.error ? 'Voice not ready' : 'Preview';
  if (r?.error) setTimeout(() => { $('preview').textContent = 'Preview'; }, 2000);
};
$('forget').onclick = () => buddy.invoke('history:clear').then(renderHistory);
$('open-log').onclick = () => buddy.invoke('open-log');
$('setup').onclick = () => buddy.invoke('onboarding:open').catch(() => {});
$('quit').onclick = () => buddy.invoke('app:quit');

buddy.on('status', s => { status = s; renderStatus(); });
buddy.on('settings', s => { settings = s; renderSettings(); });
buddy.on('history', renderHistory);
Promise.all([buddy.invoke('settings:get'), buddy.invoke('status:get'), buddy.invoke('history:get')]).then(([s, st, h]) => {
  settings = s; status = st; renderSettings(); renderHistory(h);
});
