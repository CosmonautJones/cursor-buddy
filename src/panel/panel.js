// Control panel: tabs Home (status, level, mode, lesson, conversation), Tasks (agents), Insights and Settings.
// Talks to main via window.buddy.
const $ = id => document.getElementById(id);
const HOTKEYS = { 'ctrl-alt': 'Ctrl+Alt', 'right-alt': 'Right Alt', 'ctrl-space': 'Ctrl+Space' };
const VOICE_NAMES = { af_heart: 'Heart', af_bella: 'Bella', am_michael: 'Michael', am_fenrir: 'Fenrir', bf_emma: 'Emma', bm_george: 'George' };
let settings = {}, status = {}, tasks = [];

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
  // The header mascot wears the buddy's faces: happy when ready, thinking while warming up, crossed out on a problem.
  const problem = ['signed-out', 'not-installed', 'error'].includes(status.codex) || status.stt === 'error' || status.tts === 'error';
  $('mascot').textContent = problem ? '◤(×_×)' : waiting.length ? '◤(◔_◔)' : '◤(•‿•)';
  $('mascot').classList.toggle('bad', problem);
  fillSelect($('model'), status.models || [], settings.model);
  // The vault in use (the setting, or the auto-detected default), or why there is none.
  const vaultText = !settings.vaultMemory ? 'off' : status.vault || (settings.vaultPath ? `not found: ${settings.vaultPath}` : 'not found');
  $('vault-path').textContent = vaultText; $('vault-path').title = status.vault || settings.vaultPath || '';
  $('vault-path').classList.toggle('unset', !status.vault);
  $('vault-profile').disabled = !status.vault;
  fillSelect($('voice'), status.voices || [], settings.voice, v => VOICE_NAMES[v] ? `${VOICE_NAMES[v]} (${v})` : v);
}

function renderSettings() {
  for (const k of ['fast', 'captions', 'alwaysShow', 'launchAtLogin', 'agentNetwork', 'vaultMemory']) $(k).checked = !!settings[k];
  $('access').value = settings.access; $('access').dataset.level = settings.access;
  $('access-note').textContent = ACCESS_NOTES[settings.access] || '';
  $('mode').value = settings.mode;
  $('buddyStyle').value = settings.buddyStyle;
  $('mode-note').textContent = MODE_NOTES[settings.mode] || '';
  $('agent-folder').textContent = settings.agentFolder || 'not set';
  $('agent-folder').title = settings.agentFolder || '';
  $('agent-folder').classList.toggle('unset', !settings.agentFolder);
  $('speed').value = settings.speed;
  $('speed-val').textContent = `${Number(settings.speed).toFixed(2)}x`;
  for (const r of document.querySelectorAll('input[name=hotkey]')) r.checked = r.value === settings.hotkey;
  renderStatus();
}

function renderHistory(items) {
  const recent = items.slice(-20).reverse();
  const li = (u, b) => { const el = document.createElement('li'); el.innerHTML = '<div class="u"></div><div class="b"></div>'; el.firstChild.textContent = u; el.lastChild.textContent = b; return el; };
  $('history').replaceChildren(...(recent.length ? recent.map(h => li(`you: ${h.user}`, h.assistant)) : [Object.assign(document.createElement('li'), { className: 'empty', textContent: '(•‿•) nothing yet' })]));
}

// Agent tasks: status chip, elapsed time, last progress line and Cancel while queued or running.
const elapsed = t => { const s = Math.max(0, Math.round(((t.endedAt || Date.now()) - (t.startedAt || Date.now())) / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };
function renderTasks() {
  const items = tasks.slice().reverse().map(t => {
    const li = document.createElement('li');
    li.innerHTML = '<span class="chip"></span><span class="title"></span><span class="side"></span><span class="last"></span>';
    li.querySelector('.chip').textContent = t.status; li.querySelector('.chip').classList.add(t.status);
    li.querySelector('.title').textContent = t.title; li.querySelector('.title').title = t.folder;
    li.querySelector('.last').textContent = t.status === 'done' && t.summary ? t.summary : t.last;
    const side = li.querySelector('.side');
    if (t.startedAt) side.append(Object.assign(document.createElement('span'), { className: 'muted', textContent: `${elapsed(t)} ` }));
    if (t.status === 'queued' || t.status === 'running') {
      const b = Object.assign(document.createElement('button'), { textContent: 'Cancel' });
      b.onclick = () => buddy.invoke('agents:cancel', t.id);
      side.append(b);
    }
    return li;
  });
  $('agent-tasks').replaceChildren(...(items.length ? items : [Object.assign(document.createElement('li'), { className: 'empty', textContent: '(•‿•) no agent tasks yet. Ask Buddy for code, file or script work.' })]));
}
setInterval(() => { if (tasks.some(t => t.status === 'running')) renderTasks(); }, 1000);

// The current lesson's checklist: done steps ticked, the current one highlighted.
function renderLesson(l) {
  $('lesson').hidden = !l;
  if (!l) return;
  $('lesson-goal').textContent = l.state === 'planning' ? `Planning: ${l.goal}…` : l.state === 'done' ? `Done: ${l.goal}` : l.goal;
  $('lesson-steps').replaceChildren(...l.steps.map((s, i) => Object.assign(document.createElement('li'), {
    textContent: s, className: l.done[i] ? 'done' : i === l.step - 1 && l.state !== 'done' ? 'current' : '',
  })));
}

const ACCESS_NOTES = {
  look: 'Buddy points, draws and talks, never clicks, types or starts agents.',
  ask: 'Enter or "yes" approves each action. Esc stops.',
  plan: 'Buddy shows its plan; one Enter runs it all. Risky steps still ask. Esc stops.',
  auto: 'Buddy acts without asking. Risky steps (send, delete, pay, install…) still ask. Esc stops.',
};
const MODE_NOTES = {
  buddy: 'Everyday companion: short answers, points and draws.',
  learner: 'How-to questions become step-by-step lessons.',
  dev: 'Terse; hands real work to agents in your folder.',
  focus: 'Captions only, no voice, minimal motion.',
};
// Tabs. showTab is also called by main (tray 'Tasks…', snapshots) through 'panel-tab' or executeJavaScript.
function showTab(name) {
  if (!$(`tab-${name}`)) return;
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const t of document.querySelectorAll('.tab')) t.hidden = t.id !== `tab-${name}`;
}
window.showTab = showTab;
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => showTab(b.dataset.tab);

const save = patch => buddy.invoke('settings:set', patch).then(s => { settings = s; renderSettings(); });
$('model').onchange = e => save({ model: e.target.value });
$('voice').onchange = e => save({ voice: e.target.value });
$('speed').oninput = e => { $('speed-val').textContent = `${Number(e.target.value).toFixed(2)}x`; };
$('speed').onchange = e => save({ speed: Number(e.target.value) });
for (const k of ['fast', 'captions', 'alwaysShow', 'launchAtLogin', 'agentNetwork', 'vaultMemory']) $(k).onchange = e => save({ [k]: e.target.checked });
$('access').onchange = e => save({ access: e.target.value });
$('mode').onchange = e => save({ mode: e.target.value });
$('buddyStyle').onchange = e => save({ buddyStyle: e.target.value });
for (const r of document.querySelectorAll('input[name=hotkey]')) r.onchange = e => save({ hotkey: e.target.value });
$('preview').onclick = async () => {
  $('preview').disabled = true; $('preview').textContent = 'Speaking…';
  const r = await buddy.invoke('voice:preview').catch(err => ({ error: err.message }));
  $('preview').disabled = false; $('preview').textContent = r?.error ? 'Voice not ready' : 'Preview';
  if (r?.error) setTimeout(() => { $('preview').textContent = 'Preview'; }, 2000);
};
$('agent-pick').onclick = async () => {
  const r = await buddy.invoke('agents:pick-folder').catch(err => ({ error: err.message }));
  $('agent-error').hidden = !r?.error;
  $('agent-error').textContent = r?.error ? `Can't use that folder: ${r.error}.` : '';
};
const vaultResult = r => { $('vault-error').hidden = !r?.error; $('vault-error').textContent = r?.error ? `Can't use that: ${r.error}.` : ''; };
$('vault-pick').onclick = () => buddy.invoke('vault:pick').catch(err => ({ error: err.message })).then(vaultResult);
$('vault-profile').onclick = () => buddy.invoke('vault:open-profile').catch(err => ({ error: err.message })).then(vaultResult);
$('lesson-stop').onclick = () => buddy.invoke('lesson:stop');
$('forget').onclick = () => buddy.invoke('history:clear').then(renderHistory);
$('open-log').onclick = () => buddy.invoke('open-log');
$('setup').onclick = () => buddy.invoke('onboarding:open').catch(() => {});
$('quit').onclick = () => buddy.invoke('app:quit');

buddy.on('status', s => { status = s; renderStatus(); });
buddy.on('settings', s => { settings = s; renderSettings(); });
buddy.on('history', renderHistory);
buddy.on('agents', list => { tasks = list; renderTasks(); });
buddy.on('lesson', renderLesson);
// Buddy needs a folder before it can start an agent: bring the Agent card (Tasks tab) into view.
buddy.on('panel-tab', showTab);
buddy.on('panel-focus', id => { const el = $(id); if (!el) return; showTab(el.closest('.tab').id.slice(4)); el.scrollIntoView({ block: 'nearest' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2500); });
Promise.all([buddy.invoke('settings:get'), buddy.invoke('status:get'), buddy.invoke('history:get'), buddy.invoke('agents:list'), buddy.invoke('lesson:get')]).then(([s, st, h, a, l]) => {
  settings = s; status = st; tasks = a; renderSettings(); renderHistory(h); renderTasks(); renderLesson(l);
});
