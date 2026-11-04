// Control panel: tabs Home (status, level, mode, lesson, conversation), Tasks (agents), Insights (charts,
// diagnostics export) and Settings.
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
  $('mascot-face').textContent = problem ? '(×_×)' : waiting.length ? '(◔_◔)' : '(•‿•)';
  $('mascot').classList.toggle('bad', problem);
  fillSelect($('model'), status.models || [], settings.model);
  renderBrains();
  // The vault in use (the setting, or the auto-detected default), or why there is none.
  const vaultText = !settings.vaultMemory ? 'off' : status.vault || (settings.vaultPath ? `not found: ${settings.vaultPath}` : 'not found');
  $('vault-path').textContent = vaultText; $('vault-path').title = status.vault || settings.vaultPath || '';
  $('vault-path').classList.toggle('unset', !status.vault);
  $('vault-profile').disabled = !status.vault;
  fillSelect($('voice'), status.voices || [], settings.voice, v => VOICE_NAMES[v] ? `${VOICE_NAMES[v]} (${v})` : v);
}

// Brains: each role is Automatic (the model Buddy picked from your plan, in brackets) or one of the plan's models.
const BRAIN_SELECTS = { thinkModel: 'think', agentQuickModel: 'quick', agentStandardModel: 'standard', agentDeepModel: 'deep' };
function renderBrains() {
  const b = status.brains || {};
  for (const [key, role] of Object.entries(BRAIN_SELECTS)) {
    fillSelect($(key), ['', ...(status.models || [])], settings[key] || '', v => v || (b[role] ? `Automatic (${b[role]})` : 'Automatic'));
  }
  $('thinkModel').disabled = !settings.thinkDeeper;
  $('brains-note').textContent = settings.thinkDeeper && b.talk && b.think && b.talk === b.think
    ? 'Think deeper needs a different model than Talk.' : 'Deeper models use more of your ChatGPT plan.';
}

function renderSettings() {
  for (const k of ['fast', 'captions', 'alwaysShow', 'launchAtLogin', 'agentNetwork', 'vaultMemory', 'thinkDeeper']) $(k).checked = !!settings[k];
  $('access').value = settings.access; $('access').dataset.level = settings.access;
  $('access-note').textContent = ACCESS_NOTES[settings.access] || '';
  $('mode').value = settings.mode;
  $('buddyStyle').value = settings.buddyStyle;
  $('mode-note').textContent = MODE_NOTES[settings.mode] || '';
  $('agent-folder').textContent = settings.agentFolder || 'not set';
  $('agent-folder').title = settings.agentFolder || '';
  $('agent-folder').classList.toggle('unset', !settings.agentFolder);
  $('agentMaxRunning').value = String(settings.agentMaxRunning || 2);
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

// Agent task board: groups Running · Queued · Done · Failed / cancelled, newest first. Each task: status chip,
// title, folder, elapsed time, last line and its actions; View summary expands the summary and changed files.
const elapsed = t => { const s = Math.max(0, Math.round(((t.endedAt || Date.now()) - (t.startedAt || Date.now())) / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };
const folderName = f => String(f || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
const GROUPS = [['running', 'Running', s => s === 'running'], ['queued', 'Queued', s => s === 'queued'], ['done', 'Done', s => s === 'done'], ['ended', 'Failed / cancelled', s => s === 'failed' || s === 'cancelled']];
const expanded = new Set();
const el = (tag, className, text) => Object.assign(document.createElement(tag), className ? { className } : {}, text != null ? { textContent: text } : {});
function taskButton(label, fn) { const b = el('button', '', label); b.onclick = fn; return b; }
function taskItem(t) {
  const li = el('li', `task ${t.status}`);
  const head = el('div', 'head');
  head.append(el('span', `chip ${t.status}`, t.status), Object.assign(el('span', 'title', t.title), { title: t.title }), el('span', 'time muted', t.startedAt ? elapsed(t) : ''));
  const ended = !['queued', 'running'].includes(t.status);
  const brainTag = t.model ? `${t.tier || 'standard'} · ${t.model}` : t.tier && t.tier !== 'standard' ? t.tier : '';
  const meta = [folderName(t.folder), t.filesChanged ? `${t.filesChanged} file${t.filesChanged === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  li.append(head);
  const row = el('div', 'last-row'); // the last line (expanded: the detail shows it in full) and the brain it runs on
  if (!(ended && expanded.has(t.id))) row.append(Object.assign(el('span', 'last', t.status === 'done' && t.summary ? t.summary : t.last), { title: t.folder }));
  if (brainTag) row.append(Object.assign(el('span', 'brain', brainTag), { title: t.model ? `${t.tier || 'standard'} tier, runs on ${t.model}` : `${t.tier} tier` }));
  if (row.childNodes.length) li.append(row);
  const acts = el('div', 'acts');
  acts.append(el('span', 'meta', meta));
  if (!ended) acts.append(taskButton('Cancel', () => buddy.invoke('agents:cancel', t.id)));
  if (t.status !== 'queued') acts.append(taskButton('Open folder', () => buddy.invoke('agents:open-folder', t.id)));
  if (ended) {
    acts.append(taskButton(expanded.has(t.id) ? 'Hide summary' : 'View summary', () => { expanded.has(t.id) ? expanded.delete(t.id) : expanded.add(t.id); renderTasks(); }));
    acts.append(taskButton('Retry', async () => { const r = await buddy.invoke('agents:retry', t.id).catch(err => ({ error: err.message })); $('board-sum').textContent = r?.error || 'retry offered: Enter to start'; }));
  }
  li.append(acts);
  if (ended && expanded.has(t.id)) {
    const d = el('div', 'detail');
    d.append(el('p', '', t.summary || (t.status === 'done' ? 'No summary.' : t.last)));
    d.append(el('div', 'muted', t.files?.length ? `Changed files${t.filesChanged > t.files.length ? ` (first ${t.files.length} of ${t.filesChanged})` : ''}:` : 'No changed files reported.'));
    if (t.files?.length) { const ul = el('ul', 'files'); for (const f of t.files) ul.append(el('li', '', f)); d.append(ul); }
    li.append(d);
  }
  return li;
}
function renderTasks() {
  const newest = tasks.slice().reverse();
  const groups = GROUPS.map(([id, name, match]) => [id, name, newest.filter(t => match(t.status))]).filter(([, , list]) => list.length);
  $('board-sum').textContent = ['running', 'queued', 'done', 'failed', 'cancelled'].map(s => [s, tasks.filter(t => t.status === s).length]).filter(([, n]) => n).map(([s, n]) => `${n} ${s}`).join(' · ');
  if (!groups.length) {
    const empty = el('div', 'empty-state');
    empty.append(el('div', 'mascot big', '(•‿•)⚙'), el('div', '', 'no agent tasks yet'), el('div', 'muted note', 'Ask Buddy for code, file or script work in your folder. In Dev mode it can start up to three at once.'));
    return $('agent-tasks').replaceChildren(empty);
  }
  $('agent-tasks').replaceChildren(...groups.map(([id, name, list]) => {
    const g = el('section', `group ${id}`);
    g.append(el('h3', '', `${name} · ${list.length}`));
    const ol = el('ol'); ol.append(...list.map(taskItem)); g.append(ol);
    return g;
  }));
}
// For main's snapshots: a sample board, and a task shown expanded.
window.setTasks = list => { tasks = list; renderTasks(); };
window.expandTask = id => { expanded.add(id); renderTasks(); };
setInterval(() => { if (tasks.some(t => t.status === 'running')) renderTasks(); }, 1000);

// Upcoming reminders and timers, soonest first, each with Cancel.
const whenText = at => { const d = new Date(at), today = new Date().toDateString() === d.toDateString(); return `${today ? '' : `${d.toLocaleDateString(undefined, { weekday: 'short' })} `}${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`; };
function renderReminders(list) {
  $('reminders-card').hidden = !list.length;
  $('reminders').replaceChildren(...list.map(r => {
    const li = el('li');
    li.append(el('span', 'when', whenText(r.at)), Object.assign(el('span', 'what', r.timer ? 'timer' : r.text), { title: r.text }), taskButton('Cancel', () => buddy.invoke('reminders:cancel', r.id).then(renderReminders)));
    return li;
  }));
}

// The current lesson's checklist: done steps ticked, the current one highlighted.
function renderLesson(l) {
  $('lesson').hidden = !l;
  if (!l) return;
  $('lesson-goal').textContent = l.state === 'planning' ? `Planning: ${l.goal}…` : l.state === 'done' ? `Done: ${l.goal}` : l.goal;
  $('lesson-steps').replaceChildren(...l.steps.map((s, i) => Object.assign(document.createElement('li'), {
    textContent: s, className: l.done[i] ? 'done' : i === l.step - 1 && l.state !== 'done' ? 'current' : '',
  })));
}

// Insights: inline SVG charts of the last 30 days from insights:get (aggregate in src/insights.js). Each
// chart's <title> carries the same words as its visible summary line.
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const secs = ms => ms == null ? '–' : `${(ms / 1000).toFixed(1)} s`;
const dur = ms => ms == null ? '–' : ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${Math.round(ms % 60_000 / 1000)}s`;
const md = date => { const [, m, d] = date.split('-'); return `${+m}/${+d}`; };
function setChart(id, inner, summary) {
  const svg = $(id);
  svg.dataset.base ||= svg.querySelector('title').textContent;
  svg.innerHTML = `<title id="${id}-title">${esc(svg.dataset.base)}: ${esc(summary)}</title>${inner}`;
}
// One horizontal 100% bar: [[count, cssClass]].
function stacked(id, parts, summary) {
  const w = Number($(id).viewBox.baseVal.width), total = parts.reduce((s, [n]) => s + n, 0);
  let x = 0, inner = '';
  if (!total) inner = `<rect class="f-empty" x="0" y="0" width="${w}" height="12"/>`;
  for (const [n, cls] of parts) { if (!n) continue; const pw = n / total * w; inner += `<rect class="${cls}" x="${x.toFixed(2)}" y="0" width="${pw.toFixed(2)}" height="12"/>`; x += pw; }
  setChart(id, inner, summary);
}
const legend = parts => parts.map(([n, cls, name]) => `<span class="key"><i class="${cls}"></i>${esc(name)} ${n}</span>`).join('');

function renderInsights(a) {
  const ac = a.actions, ag = a.agents, ls = a.lessons;
  const actionTotal = ac.approved + ac.auto + ac.rejected + ac.blocked + ac.failed, agentTotal = ag.done + ag.failed + ag.cancelled, stepTotal = ls.pass + ls.fail + ls.abandon;
  const any = a.turns || actionTotal || agentTotal || stepTotal || a.features.length;
  $('insights-empty').hidden = !!any; $('insights').hidden = !any;
  if (!any) return;
  // Turns per day: 14 bars, today last; date labels under the first, middle and last bar.
  const W = 352, slot = W / 14, max = Math.max(1, ...a.days.map(d => d.turns));
  const bars = a.days.map((d, i) => {
    const h = d.turns ? Math.max(3, d.turns / max * 38) : 1.5, x = i * slot + 4;
    return `<rect class="${d.turns ? 'f-accent' : 'f-empty'}" x="${x.toFixed(1)}" y="${(40 - h).toFixed(1)}" width="${(slot - 8).toFixed(1)}" height="${h.toFixed(1)}" rx="2"/>`;
  }).join('');
  const labels = [0, 6, 13].map(i => `<text x="${(i * slot + slot / 2).toFixed(1)}" y="52" text-anchor="middle">${i === 13 ? 'today' : md(a.days[i].date)}</text>`).join('');
  const last14 = a.days.reduce((s, d) => s + d.turns, 0), busiest = a.days.reduce((b, d) => d.turns > b.turns ? d : b, a.days[0]);
  setChart('ins-turns', bars + labels, `${last14} turns${busiest.turns ? `, most ${busiest.turns} on ${md(busiest.date)}` : ''}`);
  $('ins-turns-sum').textContent = `${last14} turns${busiest.turns ? ` · max ${busiest.turns}/day` : ''}`;
  // First audio: p90 (dashed) and p50 lines per day, gaps where a day had no turns.
  const vals = a.latency.series.flatMap(p => [p.p50, p.p90]).filter(v => v != null), top = Math.max(1000, ...vals);
  const y = v => (40 - v / top * 26).toFixed(1), cx = i => (i * slot + slot / 2).toFixed(1);
  const line = key => a.latency.series.reduce((d, p, i, s) => p[key] == null ? d : `${d}${i && s[i - 1][key] != null ? 'L' : 'M'}${cx(i)} ${y(p[key])} `, '');
  const dots = a.latency.series.map((p, i) => p.p50 == null ? '' : `<circle class="f-accent" cx="${cx(i)}" cy="${y(p.p50)}" r="2.2"/>`).join('');
  setChart('ins-lat', `<line class="grid faint" x1="0" x2="${W}" y1="14.5" y2="14.5"/><line class="grid" x1="0" x2="${W}" y1="40.5" y2="40.5"/><text x="${W}" y="9" text-anchor="end">${secs(top)}</text><path class="s-p90" d="${line('p90')}"/><path class="s-p50" d="${line('p50')}"/>${dots}`,
    `p50 ${secs(a.latency.p50)}, p90 ${secs(a.latency.p90)} over 30 days`);
  $('ins-lat-sum').innerHTML = `<b class="k-p50">p50 ${secs(a.latency.p50)}</b> · <span class="k-p90">p90 ${secs(a.latency.p90)}</span>`;
  // Outcomes.
  const actParts = [[ac.approved, 'f-ok', 'approved'], [ac.auto, 'f-auto', 'auto'], [ac.rejected, 'f-muted', 'rejected'], [ac.blocked, 'f-bad', 'blocked'], [ac.failed, 'f-failed', 'failed']];
  stacked('ins-act', actParts, actParts.filter(([n]) => n).map(([n, , name]) => `${n} ${name}`).join(', ') || 'none');
  $('ins-act-sum').textContent = `${actionTotal} action${actionTotal === 1 ? '' : 's'}`;
  $('ins-act-legend').innerHTML = legend(actParts);
  const agParts = [[ag.done, 'f-ok', 'done'], [ag.failed, 'f-bad', 'failed'], [ag.cancelled, 'f-muted', 'cancelled']];
  stacked('ins-agents', agParts, agentTotal ? agParts.filter(([n]) => n).map(([n, , name]) => `${n} ${name}`).join(', ') : 'none');
  $('ins-agents-legend').innerHTML = legend(agParts);
  $('ins-agents-sum').textContent = agentTotal ? `${ag.done}/${agentTotal} done · median ${dur(ag.medianMs)}` : 'no agent tasks yet';
  const lsParts = [[ls.pass, 'f-ok', 'pass'], [ls.fail, 'f-warn', 'fail'], [ls.abandon, 'f-muted', 'abandoned']];
  const passRate = stepTotal ? Math.round(ls.pass / stepTotal * 100) : null;
  stacked('ins-lessons', lsParts, stepTotal ? `${passRate}% of ${stepTotal} steps passed` : 'none');
  $('ins-lessons-legend').innerHTML = legend(lsParts);
  $('ins-lessons-sum').textContent = stepTotal ? `${passRate}% pass · ${stepTotal} steps` : 'no lessons yet';
  // Brains: turns and first-audio p50 per model, how often talk handed off, agent runs per tier.
  const br = a.brains || { models: [], tiers: {} }, topTurns = br.models[0]?.turns || 1;
  $('ins-brains').innerHTML = br.models.length ? br.models.map(m => `<li><span class="name" title="${esc(m.name)}">${esc(m.name)}</span><span class="meter"><i style="width:${Math.round(m.turns / topTurns * 100)}%"></i></span><span class="n">${m.turns} · ${secs(m.p50)}</span></li>`).join('') : '<li class="muted">none yet</li>';
  const tierRuns = ['quick', 'standard', 'deep'].filter(k => br.tiers?.[k]).map(k => `${br.tiers[k]} ${k}`).join(', ');
  $('ins-brains-sum').textContent = [br.escalationRate != null && `${Math.round(br.escalationRate * 100)}% thought deeper`, tierRuns && `agents ${tierRuns}`].filter(Boolean).join(' · ');
  // Rankings.
  const top1 = a.categories[0]?.count || 1;
  $('ins-cats').innerHTML = a.categories.length ? a.categories.map(c => `<li><span class="name">${esc(c.name)}</span><span class="meter"><i style="width:${Math.round(c.count / top1 * 100)}%"></i></span><span class="n">${c.count}</span></li>`).join('') : '<li class="muted">none yet</li>';
  $('ins-feats').innerHTML = a.features.length ? a.features.map(f => `<span class="chip">${esc(f.name)} ×${f.count}</span>`).join('') : '<span class="muted">none yet</span>';
}
const loadInsights = () => buddy.invoke('insights:get').then(renderInsights).catch(() => {});
const EXPORT_NOTE = 'Log, events and settings, no transcripts';
$('export').onclick = async () => {
  $('export').disabled = true;
  const r = await buddy.invoke('diagnostics:export').catch(err => ({ error: err.message }));
  $('export').disabled = false;
  $('export-note').textContent = r?.error ? `Export failed: ${r.error}` : r?.file ? `Saved ${r.file.split(/[\\/]/).pop()}` : EXPORT_NOTE;
  $('export-note').classList.toggle('bad', !!r?.error);
};

const ACCESS_NOTES = {
  look: 'Buddy points, draws and talks, never clicks, types or starts agents.',
  ask: 'Enter or "yes" approves each action. Esc stops.',
  plan: 'Buddy shows its plan; one Enter runs it all. Risky steps still ask. Esc stops.',
  auto: 'Buddy just does it. Only the risky step (send, delete, pay, install…) asks first. Esc stops.',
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
  if (name === 'insights') loadInsights();
}
window.showTab = showTab;
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => showTab(b.dataset.tab);

const save = patch => buddy.invoke('settings:set', patch).then(s => { settings = s; renderSettings(); });
$('model').onchange = e => save({ model: e.target.value });
$('voice').onchange = e => save({ voice: e.target.value });
$('speed').oninput = e => { $('speed-val').textContent = `${Number(e.target.value).toFixed(2)}x`; };
$('speed').onchange = e => save({ speed: Number(e.target.value) });
for (const k of ['fast', 'captions', 'alwaysShow', 'launchAtLogin', 'agentNetwork', 'vaultMemory', 'thinkDeeper']) $(k).onchange = e => save({ [k]: e.target.checked });
for (const k of Object.keys(BRAIN_SELECTS)) $(k).onchange = e => save({ [k]: e.target.value });
$('access').onchange = e => save({ access: e.target.value });
$('mode').onchange = e => save({ mode: e.target.value });
$('buddyStyle').onchange = e => save({ buddyStyle: e.target.value });
$('agentMaxRunning').onchange = e => save({ agentMaxRunning: Number(e.target.value) });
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
buddy.on('reminders', renderReminders);
// Buddy needs a folder before it can start an agent: bring the Agent card (Tasks tab) into view.
buddy.on('panel-tab', showTab);
buddy.on('panel-focus', id => { const el = $(id); if (!el) return; showTab(el.closest('.tab').id.slice(4)); el.scrollIntoView({ block: 'nearest' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2500); });
Promise.all([buddy.invoke('settings:get'), buddy.invoke('status:get'), buddy.invoke('history:get'), buddy.invoke('agents:list'), buddy.invoke('lesson:get'), buddy.invoke('reminders:list')]).then(([s, st, h, a, l, rem]) => {
  settings = s; status = st; tasks = a; renderSettings(); renderHistory(h); renderTasks(); renderLesson(l); renderReminders(rem);
});
