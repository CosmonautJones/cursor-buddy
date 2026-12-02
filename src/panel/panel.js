// Control panel: tabs Home (status, access level, mode, lesson, reminders, recent), Tasks (work folder and
// agent board), Insights (charts), Learned (what Buddy learned with you) and Settings. Talks to main via window.buddy.
const $ = id => document.getElementById(id);
const { foldHistory, middleTruncate } = PanelView;
const HOTKEYS = { 'ctrl-alt': 'Ctrl+Alt', 'right-alt': 'Right Alt', 'ctrl-space': 'Ctrl+Space' };
const VOICE_NAMES = { af_heart: 'Heart', af_bella: 'Bella', am_michael: 'Michael', am_fenrir: 'Fenrir', bf_emma: 'Emma', bm_george: 'George' };
let settings = {}, status = {}, tasks = [], statusOpen = false;

function fillSelect(sel, items, value, label = x => x) {
  const list = items.includes(value) ? items : [value, ...items];
  const key = list.map(v => `${v}=${label(v)}`).join('|');
  if (sel.dataset.key !== key) {
    sel.dataset.key = key;
    sel.replaceChildren(...list.map(v => new Option(label(v), v)));
  }
  sel.value = value;
}
const checkRadio = (name, value) => { for (const r of document.querySelectorAll(`input[name=${name}]`)) r.checked = r.value === String(value); };

// Status: [text, dot class] per part; the summary row says "All set" and stays folded unless something is
// not ready (or the user opens it).
const speech = (name) => {
  const s = status[name];
  if (s === 'downloading') return [`Downloading ${status[`${name}Pct`] || 0}%`, 'busy'];
  if (s === 'ready') return [status.device === 'webgpu' ? 'Ready · GPU' : status.device === 'wasm' ? 'Ready · CPU' : 'Ready', 'ok'];
  return s === 'error' ? ['Failed', 'bad'] : ['Loading…', 'busy'];
};
const CODEX = { starting: 'Starting…', restarting: 'Reconnecting…', 'signed-out': 'Signed out', 'not-installed': 'Not installed', error: 'Error' };
const codexBad = () => ['signed-out', 'not-installed', 'error'].includes(status.codex);
// The header's one caption line: the hotkey hint, or what is in the way.
function problemLine() {
  const c = status.codex;
  if (c === 'not-installed') return 'Codex isn’t installed. Open Setup.';
  if (c === 'signed-out') return 'Sign in to ChatGPT in Setup.';
  if (c === 'error') return 'Codex hit an error. See the log.';
  if (status.stt === 'error' || status.tts === 'error') return 'A speech model didn’t load. Try again in Setup.';
  if (c !== 'ready') return c === 'restarting' ? 'Reconnecting to Codex…' : 'Starting Codex…';
  if (status.stt !== 'ready') return `Warming up ears${status.sttPct ? ` ${status.sttPct}%` : '…'}`;
  if (status.tts !== 'ready') return `Warming up voice${status.ttsPct ? ` ${status.ttsPct}%` : '…'}`;
  return '';
}

function renderStatus() {
  const set = (id, [text, cls]) => { $(`st-${id}`).textContent = text; $(`dot-${id}`).className = `dot ${cls}`; };
  set('codex', status.codex === 'ready' ? ['Ready', 'ok'] : [CODEX[status.codex] || status.codex, codexBad() ? 'bad' : 'busy']);
  set('stt', speech('stt'));
  set('tts', speech('tts'));
  $('st-usage').textContent = status.usage || '';
  $('version').textContent = status.version ? `Cursor Buddy ${status.version}` : '';
  const problem = problemLine(), broken = codexBad() || status.stt === 'error' || status.tts === 'error';
  const open = statusOpen || !!problem;
  $('st-summary').textContent = !problem ? 'All set' : broken ? 'Needs attention' : 'Getting ready…';
  $('st-dot').className = `dot ${!problem ? 'ok' : broken ? 'bad' : 'busy'}`;
  $('st-chevron').classList.toggle('down', open);
  $('status-summary').setAttribute('aria-expanded', String(open));
  for (const r of document.querySelectorAll('#status .detail')) r.hidden = !open || (r.id === 'usage-row' && !status.usage);
  $('headline').textContent = problem || `Hold ${HOTKEYS[settings.hotkey] || 'Ctrl+Alt'} and talk`;
  $('headline').classList.toggle('bad', broken);
  // The header mascot wears the buddy's faces: happy when ready, thinking while warming up, crossed out on a problem.
  $('mascot-face').textContent = broken ? '(×_×)' : problem ? '(◔_◔)' : '(•‿•)';
  $('mascot').classList.toggle('bad', broken);
  fillSelect($('model'), status.models || [], settings.model, PanelView.modelName); $('model').title = settings.model || '';
  renderBrains();
  // The vault in use (the setting, or the auto-detected default), or why there is none.
  const vaultText = !settings.vaultMemory ? 'Off' : status.vault || (settings.vaultPath ? `Not found: ${settings.vaultPath}` : 'No vault found');
  $('vault-path').textContent = middleTruncate(vaultText); $('vault-path').title = status.vault || settings.vaultPath || '';
  $('vault-path').classList.toggle('unset', !status.vault);
  $('vault-profile').disabled = !status.vault;
  fillSelect($('voice'), status.voices || [], settings.voice, v => VOICE_NAMES[v] || v);
}
$('status-summary').onclick = () => { statusOpen = !statusOpen; renderStatus(); };

// Brains: each role is Auto (the model Buddy picked from your plan) or one of the plan's models.
const BRAIN_SELECTS = { thinkModel: 'think', agentQuickModel: 'quick', agentStandardModel: 'standard', agentDeepModel: 'deep' };
function renderBrains() {
  const b = status.brains || {};
  for (const [key, role] of Object.entries(BRAIN_SELECTS)) {
    fillSelect($(key), ['', ...(status.models || [])], settings[key] || '', v => (v ? PanelView.modelName(v) : b[role] ? `Auto (${PanelView.modelName(b[role])})` : 'Auto'));
    $(key).title = settings[key] ? settings[key] : b[role] ? `Automatic: ${b[role]}, picked from your plan` : 'Automatic';
  }
  $('thinkModel').disabled = !settings.thinkDeeper;
  $('brains-note').textContent = settings.thinkDeeper && b.talk && b.think && b.talk === b.think
    ? 'Think deeper needs a different model than Talk.' : 'Deeper models use more of your ChatGPT plan.';
}

const TOGGLES = ['fast', 'captions', 'alwaysShow', 'launchAtLogin', 'agentNetwork', 'vaultMemory', 'thinkDeeper', 'sounds', 'learning', 'learnShots', 'localModelAllowLan'];
function renderSettings() {
  for (const k of TOGGLES) $(k).checked = !!settings[k];
  checkRadio('access', settings.access);
  $('access-note').textContent = PanelView.accessHelp(settings.access);
  checkRadio('mode', settings.mode);
  $('mode-note').textContent = MODE_NOTES[settings.mode] || '';
  checkRadio('buddyStyle', settings.buddyStyle);
  checkRadio('hotkey', settings.hotkey);
  checkRadio('agentMaxRunning', settings.agentMaxRunning || 2);
  renderProvider();
  renderFolders();
  $('speed').value = settings.speed;
  showSpeed(settings.speed);
  renderStatus();
}
function showSpeed(v) {
  const el = $('speed');
  el.style.setProperty('--pct', `${(v - el.min) / (el.max - el.min) * 100}%`);
  $('speed-val').textContent = `${Number(v).toFixed(2)}×`;
}

// Full local conversation, act-loop steps folded into the request that started them; rendered in pages so a
// long archive stays responsive.
let historyItems = [], historyLimit = 30;
const openHistory = new Set();
function renderHistory(items) {
  historyItems = items;
  const folded = foldHistory(items), recent = folded.slice(-historyLimit).reverse();
  if (!recent.length) {
    openHistory.clear(); historyLimit = 30;
    const empty = el('div', 'empty');
    empty.append(el('div', 'mascot', '(•‿•)'), el('div', '', `Hold ${HOTKEYS[settings.hotkey] || 'Ctrl+Alt'} and ask about your screen.`));
    $('forget').hidden = true;
    return $('history').replaceChildren(empty);
  }
  $('forget').hidden = false;
  const cards = recent.map(h => {
    const key = h.id || `${h.at}:${h.user}`;
    const item = el('details', 'item'), summary = el('summary', 'history-summary');
    item.open = openHistory.has(key);
    item.ontoggle = () => { if (item.open) openHistory.add(key); else openHistory.delete(key); };
    const asked = el('div', 'u', h.user);
    if (h.steps > 1) asked.append(el('span', 'steps', ` · ${h.steps} steps`));
    summary.append(asked, el('div', 'b', h.assistant || (h.status === 'pending' ? 'Waiting for Buddy…' : 'No response recorded')));
    summary.append(el('span', 'history-expand', 'Read / copy'));
    const full = el('div', 'history-full');
    full.append(el('div', 'muted t-caption', new Date(h.at).toLocaleString()), el('strong', '', 'You'), el('div', 'history-text', h.user));
    // a folded act loop lists each step's line in order; one exchange shows its answer
    const said = h.lines.filter(Boolean), reply = said.join('\n');
    full.append(el('strong', '', 'Buddy'));
    if (said.length > 1) { const ol = el('ol', 'history-steps'); for (const line of said) ol.append(el('li', 'history-text', line)); full.append(ol); }
    else full.append(el('div', 'history-text', reply || 'No response recorded'));
    if (h.status && h.status !== 'complete') full.append(el('div', 'muted t-caption', h.status === 'pending' ? 'Awaiting response' : h.status));
    if (h.error) full.append(el('div', 'bad', h.error));
    const actions = el('div', 'history-actions');
    const copy = (label, text) => {
      const button = taskButton(label, async () => {
        try { const ok = await buddy.invoke('history:copy', text); button.textContent = ok ? 'Copied' : 'Copy failed'; }
        catch { button.textContent = 'Copy failed'; }
        setTimeout(() => { button.textContent = label; }, 1500);
      });
      return button;
    };
    actions.append(copy('Copy prompt', h.user), copy('Copy response', reply), copy('Copy both', `You: ${h.user}\n\nBuddy: ${reply}`));
    full.prepend(actions);
    if (h.raw) {
      const raw = el('details', 'history-raw');
      raw.append(el('summary', '', 'Original response'), el('div', 'history-text', h.raw), copy('Copy original', h.raw));
      full.append(raw);
    }
    item.append(summary, full);
    return item;
  });
  if (folded.length > historyLimit) cards.push(taskButton(`Show older (${folded.length - historyLimit})`, () => { historyLimit += 30; renderHistory(historyItems); }));
  $('history').replaceChildren(...cards);
}

// Agent task board: running, queued, then ended (newest first). Each card: title, a caption line (status dot,
// status, elapsed, tier · model), the last line and plain actions; View summary expands the summary and files.
const elapsed = t => { const s = Math.max(0, Math.round(((t.endedAt || Date.now()) - (t.startedAt || Date.now())) / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };
const folderName = f => String(f || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
// Order and folding: PanelView.boardList (blocked and needs-you tasks wait on the user, so they sit under the running ones).
const STATUS_WORD = { running: 'Running', queued: 'Queued', done: 'Done', failed: 'Failed', blocked: 'Blocked', 'needs-you': 'Needs you', cancelled: 'Cancelled' };
// Buddy's own review of a finished task (src/agent-review.js): shown beside the status, never hidden in a fold.
const REVIEW_WORD = { check: 'Needs a check', incomplete: 'Not finished' };
const expanded = new Set();
// What the user's last board action did ("Follow-up offered…", a refusal): its own line under the header, so the
// next agent update (several a second while agents run) can't wipe it. Clears itself after a while.
let boardNoteTimer = null;
function boardNote(text) {
  clearTimeout(boardNoteTimer);
  $('board-note').textContent = text || ''; $('board-note').hidden = !text;
  if (text) boardNoteTimer = setTimeout(() => boardNote(''), 12_000);
}
// Ended tasks shown before "Show older": a long history stays one click away instead of a very long scroll.
const BOARD_ENDED = 12;
let boardLimit = BOARD_ENDED;
// Follow-up drafts by task id. While one has focus the board doesn't re-render, so typing is never lost.
const followDrafts = new Map();
let followRenderDue = false;
const el = (tag, className, text) => Object.assign(document.createElement(tag), className ? { className } : {}, text != null ? { textContent: text } : {});
function taskButton(label, fn) { const b = el('button', 'btn plain', label); b.onclick = fn; return b; }
function taskItem(t) {
  const card = el('article', `task ${t.status}`);
  const ended = !['queued', 'running'].includes(t.status), open = ended && expanded.has(t.id);
  card.append(Object.assign(el('div', 'title', PanelView.sentenceCase(t.title)), { title: t.title }));
  const meta = el('div', 'meta num');
  const undoable = ended && !t.worktree && !!t.snapshot?.dir && !t.resolved; // ran in place, its undo copy waits
  const decided = { merged: 'Merged', discarded: 'Discarded', continued: 'Continued', undone: 'Undone', kept: 'Kept' }[t.resolved] || ((t.worktree && !t.resolved && ended) || undoable ? 'Waiting for you' : '');
  const next = tasks.filter(x => x.parentId === t.id).map(x => x.attempt).sort((a, b) => b - a)[0];
  const lineage = [t.attempt > 1 ? `attempt ${t.attempt}` : '', next ? `followed up (attempt ${next})` : ''].filter(Boolean).join(', ');
  const doubt = ended && t.review && t.review.verdict !== 'ok' ? REVIEW_WORD[t.review.verdict] : '';
  const words = [STATUS_WORD[t.status] || t.status, doubt, t.startedAt ? elapsed(t) : '', folderName(t.folder), t.filesChanged ? `${t.filesChanged} file${t.filesChanged === 1 ? '' : 's'}` : '', decided, lineage].filter(Boolean);
  meta.append(el('span', 'dot'), el('span', '', words.map(w => w.replace(/ /g, '\u00a0')).join(' · '))); // wraps between parts, never inside "1m 20s"
  // Which provider ran it, always shown: ChatGPT or Claude Code, then the tier and model.
  const who = PanelView.providerName(t.backend || 'codex');
  const brainTag = [who, t.model ? `${t.tier || 'standard'} · ${PanelView.modelName(t.model)}` : t.tier && t.tier !== 'standard' ? t.tier : ''].filter(Boolean).join(' · ');
  meta.append(Object.assign(el('span', 'brain', brainTag), { title: `Runs on ${who}${t.model ? `, ${t.tier || 'standard'} tier, model ${t.model}` : t.tier ? `, ${t.tier} tier, plan default model` : ''}` }));
  card.append(meta);
  const last = t.status === 'done' && t.summary ? t.summary : t.blocker || t.last;
  if (!open && last && last !== 'queued') card.append(Object.assign(el('div', 'last', last), { title: t.folder }));
  if (ended && t.review?.gaps?.length) {
    const r = el('div', 'review');
    r.append(el('div', 't-caption', "Buddy's check"));
    const ul = el('ul', 'gaps'); for (const g of t.review.gaps) ul.append(el('li', '', g)); r.append(ul);
    card.append(r);
  }
  if (open) {
    const d = el('div', 'detail');
    if (t.note) d.append(el('div', 't-caption', `Follow-up: ${t.note}`));
    d.append(el('p', '', t.summary || t.blocker || (t.status === 'done' ? 'No summary.' : t.last)));
    const chain = tasks.filter(x => x.rootId && x.rootId === t.rootId && x.id !== t.id).sort((a, b) => a.attempt - b.attempt);
    if (chain.length) d.append(el('div', 't-caption', `History: ${chain.map(x => `attempt ${x.attempt} ${STATUS_WORD[x.status] || x.status}`.toLowerCase()).join(' · ')}`));
    d.append(el('div', 't-caption', t.files?.length ? `Changed files${t.filesChanged > t.files.length ? ` (first ${t.files.length} of ${t.filesChanged})` : ''}` : 'No changed files reported.'));
    if (t.worktree) d.append(el('div', 't-caption', t.resolved === 'merged' ? `Merged from ${t.worktree.branch}.` : t.resolved === 'continued' ? `Its changes carried on in a follow-up, on branch ${t.worktree.branch}.` : t.resolved ? 'Its worktree was removed.' : `On branch ${t.worktree.branch}, in its own worktree.`));
    else if (t.snapshot) d.append(el('div', 't-caption', undoable ? 'Ran in your folder. Undo puts back what it changed; files changed again since are left alone.' : t.snapshot.skipped ? `No undo copy: ${t.snapshot.skipped}.` : t.resolved === 'undone' ? 'Its changes were undone.' : 'Ran in your folder. The changes were kept.'));
    else if (t.noUndo) d.append(el('div', 't-caption', 'Ran in your folder without an undo copy.'));
    if (t.files?.length) { const ul = el('ul', 'files'); for (const f of t.files) ul.append(el('li', '', String(f).replace(/\//g, '\\'))); d.append(ul); } // one separator, as Windows writes it
    card.append(d);
  }
  const acts = el('div', 'acts');
  if (!ended) acts.append(taskButton('Cancel', () => buddy.invoke('agents:cancel', t.id)));
  if (t.status !== 'queued') acts.append(taskButton('Open folder', () => buddy.invoke('agents:open-folder', t.id)));
  // In its own worktree until the user decides: Merge puts the changes into their folder, Discard drops them.
  if (ended && t.worktree && !t.resolved) {
    const decide = (label, channel) => taskButton(label, async () => {
      const r = await buddy.invoke(channel, t.id).catch(err => ({ error: err.message }));
      boardNote(r?.error || r?.said || '');
    });
    acts.prepend(decide('Merge', 'agents:merge'), decide('Discard', 'agents:discard'));
  }
  // Ran in the folder itself (no git): Keep drops the undo copy, Undo puts back what the agent changed.
  const said = async (channel, arg) => { const r = await buddy.invoke(channel, arg).catch(err => ({ error: err.message })); boardNote(r?.error || r?.said || ''); };
  if (undoable) acts.prepend(taskButton('Keep', () => said('agents:keep', t.id)), taskButton('Undo', () => said('agents:undo', t.id)));
  if (t.status === 'blocked' && t.snapshot?.skipped) acts.prepend(taskButton('Run without undo', async () => { const r = await buddy.invoke('agents:run-without-undo', t.id).catch(err => ({ error: err.message })); boardNote(r?.error || 'Offered without undo: Buddy asks before it starts'); }));
  if (ended) {
    acts.append(taskButton(open ? 'Hide summary' : 'View summary', () => { open ? expanded.delete(t.id) : expanded.add(t.id); renderTasks(); }));
    // An attempt that was already followed up: Send back, Retry and Follow up live on its newest attempt only, so a
    // second branch of attempts can't start from an old one by mistake.
    if (next) acts.append(el('span', 't-caption muted superseded', `Continued in attempt ${next}`));
    else if (['done', 'failed'].includes(t.status) && t.review && t.review.verdict !== 'ok' && t.resolved !== 'continued') acts.prepend(taskButton('Send back', async () => { const r = await buddy.invoke('agents:followup', t.id).catch(err => ({ error: err.message })); boardNote(r?.error || 'Follow-up offered: press Enter to start'); }));
    if (!next && t.resolved !== 'continued') { // unmerged work continues in the same worktree; a continued task's newer attempt has it
      acts.append(taskButton(t.status === 'done' ? 'Run again' : 'Retry', async () => { const r = await buddy.invoke('agents:retry', t.id).catch(err => ({ error: err.message })); boardNote(r?.error || 'Offered again: press Enter to start'); }));
      acts.append(taskButton(followDrafts.has(t.id) ? 'Close' : t.status === 'needs-you' ? 'Answer' : 'Follow up', () => { followDrafts.has(t.id) ? followDrafts.delete(t.id) : followDrafts.set(t.id, { note: '', network: false, provider: t.backend || 'codex' }); renderTasks(); }));
    }
  }
  card.append(acts);
  if (ended && followDrafts.has(t.id) && t.resolved !== 'continued') card.append(followUpForm(t));
  return card;
}
// Follow up: added scope, an answer to its question, or what was fixed. The new attempt is offered for approval like
// any task, in today's folder and network settings; asking for network it didn't have is opt-in and always asked.
function followUpForm(t) {
  const draft = followDrafts.get(t.id), form = el('div', 'followup');
  const hint = { 'needs-you': 'Answer its question', blocked: 'What you fixed, or how to get past it', failed: 'What to change this time' }[t.status] || 'What else to do';
  const input = Object.assign(el('textarea', 'edit'), { value: draft.note, placeholder: hint, maxLength: 2000, rows: 2, spellcheck: true });
  input.oninput = () => { draft.note = input.value; };
  input.onblur = () => setTimeout(() => { if (followRenderDue && !document.activeElement?.closest?.('.followup')) { followRenderDue = false; renderTasks(); } }, 0);
  form.append(input);
  // The next attempt may run on the other provider; it keeps the folder, and network still follows that provider.
  const pick = Object.assign(el('select', 'popup'), { title: 'Which provider runs this attempt' });
  pick.append(...Object.entries(PanelView.PROVIDER_NAMES).map(([v, n]) => new Option(`Run on ${n}`, v)));
  pick.value = draft.provider || t.backend || 'codex';
  pick.onchange = () => { draft.provider = pick.value; pick.blur(); renderTasks(); };
  form.append(pick);
  if (!t.network && (draft.provider || t.backend || 'codex') !== 'claude') {
    const label = el('label', 't-caption'), box = Object.assign(el('input'), { type: 'checkbox', checked: draft.network });
    box.onchange = () => { draft.network = box.checked; };
    label.append(box, document.createTextNode(' Allow internet for this attempt (Buddy will ask first)'));
    form.append(label);
  }
  const send = taskButton(t.status === 'needs-you' ? 'Send answer' : 'Start follow-up', async () => {
    if (!draft.note.trim()) { boardNote(t.status === 'needs-you' ? 'Write your answer first.' : 'Write what the follow-up should do, or use Retry.'); return; }
    const r = await buddy.invoke('agents:follow-up', { id: t.id, note: draft.note, network: !!draft.network, provider: draft.provider || t.backend || 'codex' }).catch(err => ({ error: err.message }));
    if (!r?.error) followDrafts.delete(t.id);
    boardNote(r?.error || 'Follow-up offered: press Enter to start');
    renderTasks();
  });
  form.append(send);
  return form;
}
// Agents send an update per event (several a second each): the board redraws at most once a frame, and not at all
// while the panel is hidden (most of the time); it catches up when the panel shows.
let tasksFrame = 0;
function scheduleTasks() {
  if (tasksFrame) return;
  if (document.hidden) { tasksFrame = -1; return; }
  tasksFrame = requestAnimationFrame(() => { tasksFrame = 0; renderTasks(); });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && tasksFrame === -1) { tasksFrame = 0; scheduleTasks(); } });
function renderTasks() {
  if (document.activeElement?.closest?.('.followup')) { followRenderDue = true; return; } // typing a follow-up
  const { shown: list, older } = PanelView.boardList(tasks, boardLimit, t => expanded.has(t.id) || followDrafts.has(t.id));
  $('board-sum').textContent = ['running', 'needs-you', 'blocked', 'queued', 'done', 'failed', 'cancelled'].map(s => [s, tasks.filter(t => t.status === s).length]).filter(([, n]) => n).map(([s, n]) => `${n} ${s.replace('-', ' ')}`).join(' · ');
  if (!list.length) {
    const empty = el('div', 'empty');
    empty.append(el('div', 'mascot', '(•‿•)⚙'), el('div', '', 'Ask Buddy for code, file or script work in your folder.'));
    return $('agent-tasks').replaceChildren(empty);
  }
  const cards = list.map(taskItem);
  if (older) cards.push(taskButton(`Show older (${older})`, () => { boardLimit += 20; renderTasks(); }));
  $('agent-tasks').replaceChildren(...cards);
}
// For main's snapshots: a sample board, and a task shown expanded.
window.setTasks = list => { tasks = list; renderTasks(); };
window.expandTask = id => { expanded.add(id); renderTasks(); };
setInterval(() => { if (!document.hidden && tasks.some(t => t.status === 'running')) scheduleTasks(); }, 1000); // elapsed times

// Upcoming reminders and timers, soonest first, each with Cancel.
const whenText = at => { const d = new Date(at), today = new Date().toDateString() === d.toDateString(); return `${today ? '' : `${d.toLocaleDateString(undefined, { weekday: 'short' })} `}${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`; };
function renderReminders(list) {
  $('reminders-card').hidden = !list.length;
  $('reminders').replaceChildren(...list.map(r => {
    const row = el('div', 'row');
    row.append(el('span', 'when', whenText(r.at)), Object.assign(el('span', 'what', r.timer ? 'Timer' : r.text), { title: r.text }), taskButton('Cancel', () => buddy.invoke('reminders:cancel', r.id).then(renderReminders)));
    return row;
  }));
}

// Learned (SPEC §11.9): rules, lessons, routes and apps, each with Forget; rules and lessons edit inline (Enter
// saves, Esc cancels), an app's level is a segmented control (picking one pins it). Every call returns the new list.
let learnedRows = [], editing = null, checkingLearned = false, clearArmed = null;
const openRoutes = new Set();
const learnedCall = (channel, arg) => buddy.invoke(channel, arg).then(renderLearned).catch(() => {});
function learnedRow(main, sub, ...end) {
  const row = el('div', 'row'), label = el('div', 'label');
  label.append(el('div', 'text', main));
  if (sub) label.append(el('div', 'sub', sub));
  row.append(label, ...end);
  return row;
}
// An inline editor in place of the row's text: Enter saves (field: what learned:update changes), Esc cancels.
function editorRow(r, field, value, placeholder) {
  const row = el('div', 'row editing'), input = Object.assign(el('input', 'edit'), { value, placeholder, maxLength: field === 'text' ? 160 : 100, spellcheck: false });
  input.setAttribute('aria-label', placeholder);
  const done = () => { editing = null; renderLearned(learnedRows); };
  input.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); done(); }
    if (e.key === 'Enter') { e.preventDefault(); editing = null; learnedCall('learned:update', { id: r.id, [field]: input.value }); }
  };
  row.append(input, taskButton('Cancel', done));
  setTimeout(() => { input.focus(); input.select(); });
  return row;
}
const forgetButton = id => taskButton('Forget', () => learnedCall('learned:forget', id));
const editButton = id => taskButton('Edit', () => { editing = id; renderLearned(learnedRows); });
const emptyRow = text => el('div', 'row none', text);
const CHECK_WORD = { pass: 'Held at the last check', fail: 'Didn’t hold at the last check', unknown: 'Nothing wrong repeated at the last check' };
function renderLearned(list) {
  learnedRows = list || [];
  const names = Object.fromEntries(learnedRows.filter(r => r.kind === 'app').map(r => [r.app, r.name]));
  const of = kind => learnedRows.filter(r => r.kind === kind).sort((a, b) => b.created - a.created);
  const where = key => (key ? PanelView.appName(key, names) : 'Everywhere');
  const count = (id, n) => { $(id).textContent = n ? String(n) : ''; };
  const rules = of('rule'), lessons = of('lesson'), routes = of('recipe').sort((a, b) => (b.status === 'trusted') - (a.status === 'trusted')), apps = of('app').sort((a, b) => b.turns - a.turns);
  count('learned-rules-n', rules.length); count('learned-lessons-n', lessons.length); count('learned-routes-n', routes.length); count('learned-apps-n', apps.length);
  $('learned-rules').replaceChildren(...(rules.length ? rules.map(r => (editing === r.id ? editorRow(r, 'text', r.text, 'The rule')
    : learnedRow(r.text, where(r.app), editButton(r.id), forgetButton(r.id)))) : [emptyRow('Say “from now on …” to teach Buddy a rule.')]));
  $('learned-lessons').replaceChildren(...(lessons.length ? lessons.map(r => {
    if (editing === r.id) return editorRow(r, 'right', r.right, 'What you wanted');
    const row = learnedRow(PanelView.lessonLine(r, names), `asked: ${r.ask}`, editButton(r.id), forgetButton(r.id));
    if (r.checked) row.prepend(Object.assign(el('span', `dot ${{ pass: 'ok', fail: 'bad' }[r.checked.result] || ''}`), { title: CHECK_WORD[r.checked.result] }));
    else if (lessons.some(x => x.checked)) row.prepend(el('span', 'dot blank')); // keeps the texts in one column
    return row;
  }) : [emptyRow('When you correct Buddy, it notes what you wanted.')]),
  Object.assign(el('button', 'row action', checkingLearned ? 'Checking…' : 'Check what I’ve learned'), { id: 'learned-check', disabled: checkingLearned || !settings.learning || !lessons.some(r => r.shot), onclick: checkLearned }));
  const line = PanelView.checkLine(lessons);
  $('learned-check-line').textContent = line || (lessons.length && !lessons.some(r => r.shot) ? 'Checks use a lesson’s screenshot.' : '');
  $('learned-check-line').hidden = !$('learned-check-line').textContent;
  $('learned-routes').replaceChildren(...(routes.length ? routes.flatMap(r => {
    const open = openRoutes.has(r.id);
    const row = learnedRow(PanelView.sentenceCase(r.goal), where(r.app), el('span', `badge ${r.status}`, PanelView.recipeBadge(r)), forgetButton(r.id));
    row.classList.add('route');
    row.prepend(el('span', `chevron${open ? ' down' : ''}`));
    row.tabIndex = 0; row.setAttribute('role', 'button'); row.setAttribute('aria-expanded', String(open));
    const toggle = () => { open ? openRoutes.delete(r.id) : openRoutes.add(r.id); renderLearned(learnedRows); };
    row.onclick = e => { if (!e.target.closest('button')) toggle(); };
    row.onkeydown = e => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); } };
    if (!open) return [row];
    const steps = el('ol', 'steps');
    for (const st of r.steps) steps.append(el('li', '', PanelView.sentenceCase(st.label)));
    const detail = el('div', 'row block route-steps'); detail.append(steps);
    return [row, detail];
  }) : [emptyRow('Tasks Buddy finishes cleanly show up here.')]));
  $('learned-apps').replaceChildren(...(apps.length ? apps.map(r => {
    const seg = el('div', 'segmented compact');
    seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', `How well you know ${r.name}`);
    for (const level of ['new', 'familiar', 'expert']) {
      const lab = el('label'), input = Object.assign(el('input'), { type: 'radio', name: `level-${r.id}`, value: level, checked: r.level === level });
      input.onchange = () => learnedCall('learned:update', { id: r.id, level });
      lab.append(input, el('span', '', PanelView.appLevelLabel(level)));
      seg.append(lab);
    }
    return learnedRow(r.name, `${r.turns} turn${r.turns === 1 ? '' : 's'}${r.pinned ? ' · pinned' : ''}`, seg, forgetButton(r.id));
  }) : [emptyRow('Apps you use with Buddy show up here.')]));
  $('learned-clear').disabled = !learnedRows.length;
}
async function checkLearned() {
  if (checkingLearned) return;
  checkingLearned = true; renderLearned(learnedRows);
  const list = await buddy.invoke('learned:check').catch(() => learnedRows);
  checkingLearned = false; renderLearned(list);
}
// Forget everything asks first: a second tap within 3 s.
$('learned-clear').onclick = () => {
  if (!clearArmed) {
    $('learned-clear').textContent = 'Tap again to forget everything';
    clearArmed = setTimeout(() => { clearArmed = null; $('learned-clear').textContent = 'Forget everything'; }, 3000);
    return;
  }
  clearTimeout(clearArmed); clearArmed = null; $('learned-clear').textContent = 'Forget everything';
  learnedCall('learned:clear');
};
const loadLearned = () => buddy.invoke('learned:list').then(renderLearned).catch(() => {});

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
const legend = parts => parts.filter(([n]) => n).map(([n, cls, name]) => `<span class="key"><i class="${cls}"></i>${esc(name)} ${n}</span>`).join('');

function renderInsights(a) {
  const ac = a.actions, ag = a.agents, ls = a.lessons;
  const actionTotal = ac.approved + ac.auto + ac.rejected + ac.blocked + ac.failed, agentTotal = ag.done + ag.failed + ag.cancelled, stepTotal = ls.pass + ls.fail + ls.abandon;
  const lc = a.learning?.counts || {};
  const any = a.turns || actionTotal || agentTotal || stepTotal || a.features.length || lc.lessons || lc.rules || lc.recipes;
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
  const actParts = [[ac.approved, 'f-accent', 'approved'], [ac.auto, 'f-auto', 'auto'], [ac.rejected, 'f-muted', 'rejected'], [ac.blocked, 'f-bad', 'blocked'], [ac.failed, 'f-failed', 'failed']];
  stacked('ins-act', actParts, actParts.filter(([n]) => n).map(([n, , name]) => `${n} ${name}`).join(', ') || 'none');
  $('ins-act-sum').textContent = `${actionTotal} action${actionTotal === 1 ? '' : 's'}`;
  $('ins-act-legend').innerHTML = legend(actParts);
  const agParts = [[ag.done, 'f-accent', 'done'], [ag.failed, 'f-bad', 'failed'], [ag.cancelled, 'f-muted', 'cancelled']];
  stacked('ins-agents', agParts, agentTotal ? agParts.filter(([n]) => n).map(([n, , name]) => `${n} ${name}`).join(', ') : 'none');
  $('ins-agents-legend').innerHTML = legend(agParts);
  $('ins-agents-sum').textContent = agentTotal ? `${ag.done}/${agentTotal} done · median ${dur(ag.medianMs)}` : 'no agent tasks yet';
  const lsParts = [[ls.pass, 'f-accent', 'pass'], [ls.fail, 'f-bad', 'fail'], [ls.abandon, 'f-muted', 'abandoned']];
  const passRate = stepTotal ? Math.round(ls.pass / stepTotal * 100) : null;
  stacked('ins-lessons', lsParts, stepTotal ? `${passRate}% of ${stepTotal} steps passed` : 'none');
  $('ins-lessons-legend').innerHTML = legend(lsParts);
  $('ins-lessons-sum').textContent = stepTotal ? `${passRate}% pass · ${stepTotal} steps` : 'no lessons yet';
  // Brains: turns and first-audio p50 per model, how often talk handed off, agent runs per tier.
  const br = a.brains || { models: [], tiers: {} }, topTurns = br.models[0]?.turns || 1;
  $('ins-brains').innerHTML = br.models.length ? br.models.map(m => `<li><span class="name" title="${esc(m.name)}">${esc(PanelView.modelName(m.name))}</span><span class="meter"><i style="width:${Math.round(m.turns / topTurns * 100)}%"></i></span><span class="n">${m.turns} turn${m.turns === 1 ? '' : 's'} · ${secs(m.p50)} p50</span></li>`).join('') : '<li class="muted">none yet</li>';
  const tierRuns = ['quick', 'standard', 'deep'].filter(k => br.tiers?.[k]).map(k => `${br.tiers[k]} ${k}`).join(', ');
  $('ins-brains-sum').textContent = [br.escalationRate != null && `${Math.round(br.escalationRate * 100)}% thought deeper`, tierRuns && `agents ${tierRuns}`].filter(Boolean).join(' · ');
  renderLearning(a.learning);
  // Rankings.
  const top1 = a.categories[0]?.count || 1;
  $('ins-cats').innerHTML = a.categories.length ? a.categories.map(c => `<li><span class="name">${esc(c.name)}</span><span class="meter"><i style="width:${Math.round(c.count / top1 * 100)}%"></i></span><span class="n">${c.count}</span></li>`).join('') : '<li class="muted">none yet</li>';
  $('ins-feats').innerHTML = a.features.length ? a.features.map(f => `<span class="chip">${esc(f.name)} ×${f.count}</span>`).join('') : '<span class="muted">none yet</span>';
}
// Learning (SPEC §11.8): corrections per 100 turns for each of the last 4 weeks (a falling line is Buddy getting
// better), what is learned now and the last self-check.
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function renderLearning(l) {
  if (!l) return;
  const W = 352, slot = W / 4, rates = l.weeks.map(w => w.rate), top = Math.max(5, ...rates.filter(v => v != null));
  const y = v => (40 - v / top * 30).toFixed(1), cx = i => (i * slot + slot / 2).toFixed(1);
  const path = rates.reduce((d, v, i) => v == null ? d : `${d}${i && rates[i - 1] != null ? 'L' : 'M'}${cx(i)} ${y(v)} `, '');
  const dots = rates.map((v, i) => v == null ? '' : `<circle class="f-accent" cx="${cx(i)}" cy="${y(v)}" r="2.6"/><text x="${cx(i)}" y="${(Number(y(v)) - 6).toFixed(1)}" text-anchor="middle">${v.toFixed(1)}</text>`).join('');
  const labels = l.weeks.map((w, i) => `<text x="${cx(i)}" y="52" text-anchor="middle">${i === 3 ? 'this week' : md(w.week)}</text>`).join('');
  const known = l.weeks.filter(w => w.rate != null), cur = l.weeks[3].rate, prev = known.length > 1 ? known.at(-2).rate : null;
  const summary = cur == null ? 'no turns this week' : `${cur.toFixed(1)}/100 turns${prev != null && prev !== cur ? ` ${prev > cur ? '↓' : '↑'} from ${prev.toFixed(1)}` : ''}`;
  setChart('ins-learn', `<line class="grid" x1="0" x2="${W}" y1="40.5" y2="40.5"/><path class="s-p50" d="${path}"/>${dots}${labels}`, `corrections ${summary}`);
  $('ins-learn-sum').textContent = cur == null ? '' : `${summary.replace('/100 turns', ' per 100')}`;
  const c = l.counts, check = l.lastCheck;
  $('ins-learn-counts').textContent = [plural(c.lessons, 'lesson'), plural(c.rules, 'rule'), plural(c.trusted, 'trusted route'),
    check ? `last check ${check.held} of ${check.total} held` : ''].filter(Boolean).join(' · ');
}
const loadInsights = () => buddy.invoke('insights:get').then(renderInsights).catch(() => {});
const EXPORT_NOTE = 'Diagnostics hold the log, events and settings, no transcripts.';
$('export').onclick = async () => {
  $('export').disabled = true;
  const r = await buddy.invoke('diagnostics:export').catch(err => ({ error: err.message }));
  $('export').disabled = false;
  $('export-note').textContent = r?.error ? `Export failed: ${r.error}` : r?.file ? `Saved ${r.file.split(/[\\/]/).pop()}` : EXPORT_NOTE;
  $('export-note').classList.toggle('bad', !!r?.error);
};

// Each level's plain-words description is also its tooltip, so the levels can be compared without switching.
$('access-always').textContent = PanelView.ACCESS_ALWAYS;
for (const r of document.querySelectorAll('input[name=access]')) r.closest('label').title = PanelView.accessHelp(r.value);
const MODE_NOTES = {
  buddy: 'Everyday help: short answers, points and draws.',
  learner: 'How-to questions become lessons. Say “done”, “skip” or “stop teaching”.',
  dev: 'Terse. Hands real work to agents in your folder.',
  focus: 'Captions only. No voice, minimal motion.',
};
// Tabs. showTab is also called by main (tray 'Tasks…', snapshots) through 'panel-tab' or executeJavaScript.
const TAB_BUTTONS = [...document.querySelectorAll('.tabs button')];
function showTab(name) {
  if (!$(`tab-${name}`)) return;
  for (const b of TAB_BUTTONS) { const on = b.dataset.tab === name; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
  for (const t of document.querySelectorAll('.tab')) t.hidden = t.id !== `tab-${name}`;
  if (name === 'insights') loadInsights();
  if (name === 'learned') loadLearned();
}
window.showTab = showTab;
for (const b of TAB_BUTTONS) {
  b.onclick = () => showTab(b.dataset.tab);
  b.onkeydown = e => { // arrow keys move between tabs, like the segmented radios
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = TAB_BUTTONS[(TAB_BUTTONS.indexOf(b) + step + TAB_BUTTONS.length) % TAB_BUTTONS.length];
    showTab(next.dataset.tab); next.focus();
  };
}

const save = patch => buddy.invoke('settings:set', patch).then(s => { settings = s; renderSettings(); });
$('model').onchange = e => save({ model: e.target.value });
$('voice').onchange = e => save({ voice: e.target.value });
$('speed').oninput = e => showSpeed(Number(e.target.value));
$('speed').onchange = e => save({ speed: Number(e.target.value) });
for (const k of TOGGLES) $(k).onchange = e => save({ [k]: e.target.checked });
for (const k of Object.keys(BRAIN_SELECTS)) $(k).onchange = e => save({ [k]: e.target.value });
for (const name of ['access', 'mode', 'buddyStyle', 'hotkey']) {
  for (const r of document.querySelectorAll(`input[name=${name}]`)) r.onchange = e => save({ [name]: e.target.value });
}
for (const r of document.querySelectorAll('input[name=agentMaxRunning]')) r.onchange = e => save({ agentMaxRunning: Number(e.target.value) });
// Agent provider: ChatGPT (default), Claude Code or a local model. Picking Claude checks the CLI is installed and
// says what it can't do; picking Local shows its server address and model, and Check asks that server what it has.
let claudeCheck = null, localCheck = null;
function renderProvider() {
  const p = settings.agentProvider || 'codex';
  $('agentProvider').value = p;
  for (const row of document.querySelectorAll('[data-local]')) row.hidden = p !== 'local';
  if (document.activeElement !== $('localModelUrl')) $('localModelUrl').value = settings.localModelUrl || '';
  if (document.activeElement !== $('localModel')) $('localModel').value = settings.localModel || '';
  // Only the problem (not installed, server didn't answer) is red; the explanation after it stays plain.
  const check = p === 'local' ? localCheck : claudeCheck, help = PanelView.providerHelp(p, check, settings), problem = PanelView.providerProblem(p, check);
  $('agent-provider-note').replaceChildren(...(problem && help.startsWith(problem) ? [el('span', 'bad', problem), document.createTextNode(help.slice(problem.length))] : [document.createTextNode(help)]));
  if (p === 'claude' && !claudeCheck) buddy.invoke('claude:check').then(r => { claudeCheck = r || { found: false }; renderProvider(); }).catch(() => {});
}
$('agentProvider').onchange = e => { claudeCheck = null; localCheck = null; save({ agentProvider: e.target.value }); };
for (const k of ['localModelUrl', 'localModel']) $(k).onchange = e => { localCheck = null; save({ [k]: e.target.value.trim() }); };
$('local-check').onclick = async () => {
  $('local-check').disabled = true; $('local-check').textContent = 'Checking…';
  localCheck = await buddy.invoke('local-model:check').catch(err => ({ ok: false, error: err.message }));
  $('local-check').disabled = false; $('local-check').textContent = 'Check';
  $('local-models').replaceChildren(...(localCheck?.models || []).map(m => new Option(m, m)));
  renderProvider();
};
$('preview').onclick = async () => {
  $('preview').disabled = true; $('preview').textContent = 'Speaking…';
  const r = await buddy.invoke('voice:preview').catch(err => ({ error: err.message }));
  $('preview').disabled = false; $('preview').textContent = r?.error ? 'Not ready' : 'Preview';
  if (r?.error) setTimeout(() => { $('preview').textContent = 'Preview'; }, 2000);
};
// Agent folders: one row per allowed folder; the checked one is where new tasks start. Main checks every folder
// against the blocklist when it is added or picked, and again when a task starts.
function renderFolders() {
  const list = settings.agentFolders || [], add = $('agent-folder').parentElement;
  for (const r of document.querySelectorAll('#agent > .folder')) r.remove();
  add.before(...list.map(f => {
    const inUse = f === settings.agentFolder, row = el('div', 'row folder'), label = el('span', 'label path', middleTruncate(f));
    label.title = f;
    const use = inUse ? el('span', 'value', 'In use') : el('button', 'btn plain', 'Use');
    if (!inUse) { use.setAttribute('aria-label', `Use ${f} for new tasks`); use.onclick = () => folderCall('agents:use-folder', f); }
    const remove = el('button', 'btn plain', 'Remove'); remove.setAttribute('aria-label', `Remove ${f}`);
    remove.onclick = () => folderCall('agents:remove-folder', f);
    row.append(label, use, remove);
    return row;
  }));
  $('agent-folder').textContent = !list.length ? 'No folder yet' : settings.agentFolder ? '' : 'No folder in use';
}
async function folderCall(channel, folder) {
  const r = await buddy.invoke(channel, folder).catch(err => ({ error: err.message }));
  $('agent-error').hidden = !r?.error;
  $('agent-error').textContent = r?.error ? `Can't use that folder: ${r.error}.` : '';
  settings = await buddy.invoke('settings:get'); renderSettings();
}
$('agent-pick').onclick = () => folderCall('agents:pick-folder');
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
buddy.on('agents', list => { tasks = list; scheduleTasks(); });
buddy.on('lesson', renderLesson);
buddy.on('reminders', renderReminders);
buddy.on('learned', list => { if (!$('tab-learned').hidden || learnedRows.length) renderLearned(list); });
// Main applied a system material (mica) behind the window: the page background turns translucent.
buddy.on('material', on => document.documentElement.classList.toggle('material', !!on));
// Buddy needs a folder before it can start an agent: bring the Work folder group (Tasks tab) into view.
buddy.on('panel-tab', showTab);
buddy.on('panel-focus', id => { const el = $(id); if (!el) return; showTab(el.closest('.tab').id.slice(4)); el.scrollIntoView({ block: 'nearest' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2500); });
Promise.all([buddy.invoke('settings:get'), buddy.invoke('status:get'), buddy.invoke('history:get'), buddy.invoke('agents:list'), buddy.invoke('lesson:get'), buddy.invoke('reminders:list')]).then(([s, st, h, a, l, rem]) => {
  settings = s; status = st; tasks = a; renderSettings(); renderHistory(h); renderTasks(); renderLesson(l); renderReminders(rem);
});
