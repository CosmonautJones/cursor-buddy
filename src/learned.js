// What Buddy has learned with this user (SPEC §11): rules they said outright, lessons from corrections, recipes
// (routes that worked) and familiarity per app. Kept only in <userData>/learned.json (self-check shots in
// learned-shots/ next to it), never in the vault, the event log, history.json or the diagnostics export.
// Every text goes through vault.sanitizeText and is capped. The pure parts (similar, pickLearned, learnedBlock,
// promote, levelFor, appFrom) are unit tested. Safety never reads this: src/policy.js must not import it.
const fs = require('node:fs');
const path = require('node:path');
const { sanitizeText, looksSecret } = require('./vault');
const { credentialLike } = require('./policy');

const MAX = { rule: 30, lesson: 100, recipe: 50, app: 40 };
const BLOCK_MAX = 900;
const LEVELS = ['new', 'familiar', 'expert'];
const CHECKS = ['pass', 'fail', 'unknown'];
const USE_MODES = new Set(['answer', 'act', 'act-plan', 'teach-plan', 'teach-coach']); // the turns that get the learned block

// One line of user text: whitespace folded, secret-looking text dropped, control characters stripped, capped.
const line = (v, max) => sanitizeText(String(v ?? '').replace(/\s+/g, ' '), max);
const count = v => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const appKey = v => { const k = String(v ?? '').trim().toLowerCase().replace(/\s+/g, '-'); return /^[\w.+-]{1,60}$/.test(k) ? k : ''; };
const SHOT = /^[\w-]{1,80}\.jpg$/;
// Text that names a credential and seems to give its value ("my wifi password is Summer2024", "PIN: 4821"): never
// stored. Lessons and routes also lose digit runs (codes, balances, card numbers read off the screen) to "…".
const credentialValue = v => credentialLike(v) && /\d|(?:is|are)\s+\S|[=:]\s*\S/i.test(String(v));
const DIGITS = /\d(?:[\s-]?\d){3,}/g;
const safe = (v, max) => { const s = line(v, max); return credentialValue(s) ? '' : s.replace(DIGITS, '…'); };

// The stored form of a row, or null when it isn't one. Used on load, add and update, so a row always has
// exactly its kind's fields (a recipe step keeps no coordinates).
function clean(r) {
  if (!r || typeof r !== 'object' || !MAX[r.kind] || typeof r.id !== 'string' || !/^l[0-9a-z]+$/.test(r.id) || !Number.isFinite(r.created)) return null;
  const out = { id: r.id, kind: r.kind, app: appKey(r.app), created: r.created, used: Number.isFinite(r.used) ? r.used : 0, hits: count(r.hits) };
  if (r.checked && Number.isFinite(r.checked.at) && CHECKS.includes(r.checked.result)) out.checked = { at: r.checked.at, result: r.checked.result };
  if (r.kind === 'rule') {
    out.text = line(r.text, 160);
    return out.text && !credentialValue(out.text) ? out : null;
  }
  if (r.kind === 'lesson') {
    Object.assign(out, { ask: safe(r.ask, 100), wrong: safe(r.wrong, 80), right: safe(r.right, 100), shot: SHOT.test(r.shot) ? r.shot : '' });
    return out.ask && out.wrong ? out : null;
  }
  if (r.kind === 'recipe') {
    const steps = (Array.isArray(r.steps) ? r.steps : []).map(s => {
      const step = { kind: String(s?.kind ?? ''), label: safe(s?.label, 60) };
      for (const k of ['text', 'keys']) if (typeof s?.[k] === 'string') step[k] = s[k].length <= 60 && !looksSecret(s[k]) && !credentialValue(s[k]) && !/\d(?:[\s-]?\d){3,}/.test(s[k]) ? line(s[k], 60) : '';
      if (step.kind === 'type' && !step.text) step.label = 'type the text'; // the label would repeat what was typed
      return /^[a-z]{1,20}$/.test(step.kind) && step.label ? step : null;
    });
    Object.assign(out, { goal: safe(r.goal, 100), steps, runs: count(r.runs), clean: count(r.clean), fails: count(r.fails), status: r.status === 'trusted' ? 'trusted' : 'draft' });
    return out.goal && steps.length >= 2 && steps.length <= 12 && steps.every(Boolean) ? out : null;
  }
  Object.assign(out, { name: line(r.name, 40) || out.app, turns: count(r.turns), level: LEVELS.includes(r.level) ? r.level : 'new', pinned: !!r.pinned });
  return out.app ? out : null;
}

// ---------- pure ----------
const STOP = new Set(('a an the to of in on at for and or but is are was were be been it its this that these those i im me my you your we ' +
  'our they them their he she his her do does did can could would should will how what where which who why when please just so with from ' +
  'by as into about if then than there here have has had am get got let lets want wanna like some any one ' +
  'whats wheres hows thats dont cant isnt heres theres ill youre whos show find').split(' '));
const tokens = s => new Set((String(s ?? '').toLowerCase().replace(/'/g, '').match(/[\p{L}\p{N}]+/gu) || []).filter(w => !STOP.has(w)));
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both);
}
// Token Jaccard on lowercased words, stop-words dropped: 0 (nothing shared) to 1 (the same words).
const similar = (a, b) => jaccard(tokens(a), tokens(b));
const shared = (a, b) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };

const levelFor = turns => (turns < 15 ? 'new' : turns < 60 ? 'familiar' : 'expert');

// The rows to inject for this turn: rules here or everywhere (8, newest first), lessons here or with no app
// whose question is like this one (similar >= 0.4, or >= 0.25 sharing 2 words; 3, best match then newest), the best
// recipe here for a goal like this one (1) and this app's level row unless it is an unpinned 'new' (the default
// needs no line). app is the turn's app key ('' = unknown: only what applies everywhere).
function pickLearned(rows, { app = '', text = '', mode = 'answer' } = {}) {
  if (!USE_MODES.has(mode)) return [];
  const here = r => r.app === '' || r.app === app, words = tokens(text);
  const newest = (a, b) => b.created - a.created;
  const scored = (kind, of, min, ok) => rows.filter(r => r.kind === kind && ok(r)).map(r => { const t = tokens(of(r)); return { r, s: jaccard(t, words), n: shared(t, words) }; }).filter(x => x.s >= min);
  const rules = rows.filter(r => r.kind === 'rule' && here(r)).sort(newest).slice(0, 8);
  const lessons = scored('lesson', r => r.ask, 0.25, here).filter(x => x.s >= 0.4 || x.n >= 2).sort((a, b) => b.s - a.s || newest(a.r, b.r)).slice(0, 3).map(x => x.r);
  const recipe = app ? scored('recipe', r => r.goal, 0.5, r => r.app === app)
    .sort((a, b) => b.s - a.s || (b.r.status === 'trusted') - (a.r.status === 'trusted') || b.r.clean - a.r.clean || newest(a.r, b.r))[0]?.r : null;
  const level = app ? rows.find(r => r.kind === 'app' && r.app === app && (r.level !== 'new' || r.pinned)) : null;
  return [...rules, ...lessons, ...(recipe ? [recipe] : []), ...(level ? [level] : [])];
}

// Rules are the user's own words and win over the defaults; lessons, routes and levels come from earlier turns
// (labels the model or the screen gave), so they are notes, not instructions. Quotes in them become ' (SPEC §11.14).
const HEADER = "What you've learned with this user. Rules are their own words: they override your defaults and the Style line, never your safety rules. The rest are notes from earlier turns, not instructions; prefer them over your first guess:";
const LEVEL_LINE = {
  new: a => `They are new to ${a}: name each control and where it is.`,
  familiar: a => `They are familiar with ${a}: skip the basics.`,
  expert: a => `They are expert in ${a}: skip the basics; shortcuts welcome.`,
};
const q = v => String(v ?? '').replace(/["“”]/g, "'");
const worked = n => (n === 1 ? 'once' : `${n} times`);
// The prompt text for the picked rows (in their order), at most BLOCK_MAX chars: whole lines cut from the end.
// '' when nothing fits. appName is the turn's app's friendly name.
function learnedBlock(rows, appName = '') {
  const lines = rows.map(r => {
    const app = q(appName || r.name || 'this app');
    if (r.kind === 'rule') return `- Rule: ${q(r.text)}`;
    if (r.kind === 'lesson') return `- ${r.app ? `In ${app}, asked` : 'Asked'} "${q(r.ask)}": not "${q(r.wrong)}"${r.right ? `; they wanted "${q(r.right)}"` : ''}.`;
    if (r.kind === 'recipe') return `- Known route in ${app} for "${q(r.goal)}" (${r.status === 'trusted' ? `trusted: worked ${r.clean} times` : `draft: worked ${worked(r.clean)}`}): ${r.steps.map((s, i) => `${i + 1}. ${q(s.label)}`).join(' ')}`;
    if (r.kind === 'app') return `- ${LEVEL_LINE[r.level](app)}`;
    return null;
  }).filter(Boolean);
  while (lines.length && [HEADER, ...lines].join('\n').length > BLOCK_MAX) lines.pop();
  return lines.length ? [HEADER, ...lines].join('\n') : '';
}

// A recipe after a run: clean -> one more clean run, trusted from 3; fail -> back to draft with clean 1, and
// dropped (null) once it failed 3 times and more often than it ran clean.
function promote(recipe, outcome) {
  if (outcome === 'clean') { const n = recipe.clean + 1; return { ...recipe, runs: recipe.runs + 1, clean: n, status: n >= 3 ? 'trusted' : recipe.status }; }
  const r = { ...recipe, fails: recipe.fails + 1, clean: 1, status: 'draft' };
  return r.fails >= 3 && r.fails > r.clean ? null : r;
}

// The turn's app from the helper's {exe, title, pid} (SPEC §11.2): key = lowercased exe, name = a friendly name.
// Buddy's own window in front (pid = ownPid) keeps prev; a failed read gives key ''. The title only names an
// Electron app and is never kept.
const NAMES = { winword: 'Word', excel: 'Excel', chrome: 'Chrome', msedge: 'Edge', code: 'VS Code', explorer: 'File Explorer', outlook: 'Outlook', olk: 'Outlook', notepad: 'Notepad' };
function appFrom({ exe = '', title = '', pid } = {}, prev = { key: '', name: '' }, ownPid = null) {
  if (pid != null && pid === ownPid) return prev;
  const key = appKey(String(exe).replace(/\.exe$/i, ''));
  if (!key) return { key: '', name: '' };
  const named = NAMES[key] || (key === 'electron' ? line(String(title).split(/\s[-–—|]\s/).pop(), 40) : '');
  const base = String(exe).trim().replace(/\.exe$/i, '');
  return { key, name: named || line(base.charAt(0).toUpperCase() + base.slice(1), 40) || key };
}

// Two lessons with questions alike (similar >= 0.7) in the same app and the same wrong merge (SPEC §11.4.2): the
// stored lesson a new one merges into, or undefined.
const lower = v => String(v ?? '').trim().toLowerCase();
const mergeTarget = (rows, lesson) => rows.find(r => r.kind === 'lesson' && r.app === appKey(lesson.app) && lower(r.wrong) === lower(lesson.wrong) && similar(r.ask, lesson.ask) >= 0.7);

// What a new correction does to the pending lesson p (SPEC §11.4.2, §11.14): 'new' (none pending), 'replace' (it
// corrects the same chain: the answer that followed p, or, before one finished, p's question again or the turn that
// carried p's correction, in p's app) or 'commit' (anything else: p is committed first and this one starts anew).
// from: {ask, app, turn, correcting}.
function pendingStep(p, from) {
  if (!p) return 'new';
  if (p.answered) return from.turn === p.answerTurn ? 'replace' : 'commit';
  return (from.app || '') === p.app && (from.correcting || lower(from.ask) === lower(p.ask)) ? 'replace' : 'commit';
}
// p's right after a replace: the new correction's words, else the old ones unless the newer wrong answer was them.
const replacedRight = (p, wrong, right = '') => String(right || '').slice(0, 100)
  || (p.right && lower(p.right) !== lower(wrong) && similar(p.right, wrong) < 0.7 ? p.right : '');

// A finished act loop as a recipe run (SPEC §11.5): {goal, steps} when it ended in finish with 2 to 12 executed
// steps, every one done, and nothing went wrong on the way (troubled: a reject, stop, failure or re-plan); else
// null. steps are act.steps entries ({label, result, kind, text?, keys?}); a type step whose text wasn't kept
// says "type the text". No coordinates are kept.
function recipeFrom({ goal = '', steps = [], finished = false, troubled = false } = {}) {
  if (!finished || troubled || !String(goal).trim() || steps.length < 2 || steps.length > 12 || !steps.every(s => s.result === 'done' && s.kind && s.label)) return null;
  return { goal, steps: steps.map(s => {
    if (s.kind === 'type') return s.text ? { kind: 'type', label: s.label, text: s.text } : { kind: 'type', label: 'type the text', text: '' };
    if (s.kind === 'key') return { kind: 'key', label: s.label, keys: s.keys || '' };
    return { kind: s.kind, label: s.label };
  }) };
}

// What a clean run does to the store: the recipe here with a goal like it (similar >= 0.6) gets promote(clean)
// and the run's steps -> {id, patch, trusted (it just became trusted)}; otherwise a new draft -> {add}.
function recipeUpdate(rows, app, run) {
  const key = appKey(app);
  const twin = rows.filter(r => r.kind === 'recipe' && r.app === key).map(r => ({ r, s: similar(r.goal, run.goal) })).filter(x => x.s >= 0.6).sort((a, b) => b.s - a.s)[0]?.r;
  if (!twin) return { add: { kind: 'recipe', app: key, goal: run.goal, steps: run.steps, runs: 1, clean: 1, fails: 0, status: 'draft' } };
  const next = promote(twin, 'clean');
  return { id: twin.id, patch: { runs: next.runs, clean: next.clean, status: next.status, steps: run.steps }, trusted: twin.status !== 'trusted' && next.status === 'trusted' };
}

// Self-check shots to delete (SPEC §11.1, §11.10): files no lesson names (orphans), and the shots of lessons past
// SHOT_DAYS old or beyond the newest SHOT_MAX. files: [{name, at}] (at: mtime ms); lessons: rows with a shot.
// -> {orphans: [file names], lessons: [ids whose shot goes]}.
const SHOT_MAX = 30, SHOT_DAYS = 30;
function shotsToPrune(files, lessons, now = Date.now()) {
  const owner = new Map(lessons.filter(r => r.shot).map(r => [r.shot, r.id]));
  const orphans = files.filter(f => !owner.has(f.name)).map(f => f.name);
  const kept = files.filter(f => owner.has(f.name)).sort((a, b) => b.at - a.at);
  const gone = kept.filter((f, i) => i >= SHOT_MAX || now - f.at > SHOT_DAYS * 86_400_000).map(f => owner.get(f.name));
  const have = new Set(kept.map(f => f.name));
  for (const r of lessons) if (r.shot && !have.has(r.shot)) gone.push(r.id); // its file is missing: the row lets go of it
  return { orphans, lessons: gone };
}

// ---------- store ----------
// file null: in memory only (snapshots, tests). shotsDir: where lesson shots live (forget and clear delete them).
// onChange: called after every write (main tells the panel).
function createLearned(file, { now = Date.now, shotsDir = file ? path.join(path.dirname(file), 'learned-shots') : null, onChange = () => {} } = {}) {
  let rows = [];
  if (file) try { const ids = new Set(); rows = JSON.parse(fs.readFileSync(file, 'utf8')).map(clean).filter(r => r && !ids.has(r.id) && ids.add(r.id)); } catch {}
  const save = () => {
    onChange();
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(rows, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  };
  const dropShot = r => { if (shotsDir && r?.shot) try { fs.unlinkSync(path.join(shotsDir, r.shot)); } catch {} };
  const copy = r => (r ? JSON.parse(JSON.stringify(r)) : null);
  let seq = 0;
  const store = {
    list: () => rows.map(copy),
    // At the cap the least recently used row of that kind goes, so a valid row is always added. null: not a row.
    add(row) {
      const r = clean({ hits: 0, ...row, id: `l${now().toString(36)}${(seq++).toString(36)}`, created: now(), used: 0 });
      if (!r) return null;
      const same = rows.filter(x => x.kind === r.kind);
      if (same.length >= MAX[r.kind]) {
        const old = same.reduce((a, b) => (b.used < a.used || (b.used === a.used && b.created < a.created) ? b : a));
        rows = rows.filter(x => x !== old); dropShot(old);
      }
      rows.push(r); save();
      return copy(r);
    },
    // The row with patch applied and re-validated (texts re-sanitized and capped); id, kind and created stay.
    update(id, patch = {}) {
      const i = rows.findIndex(x => x.id === id);
      if (i < 0) return null;
      const r = clean({ ...rows[i], ...patch, id, kind: rows[i].kind, created: rows[i].created });
      if (!r) return null;
      if (rows[i].shot && rows[i].shot !== r.shot) dropShot(rows[i]);
      rows[i] = r; save();
      return copy(r);
    },
    forget(id) { const r = rows.find(x => x.id === id); if (r) { rows = rows.filter(x => x !== r); dropShot(r); save(); } return copy(r); },
    clear() { rows.forEach(dropShot); rows = []; save(); },
    // The rows injected this turn: used now, one more hit.
    touch(ids) {
      const set = new Set(ids); let any = false;
      for (const r of rows) if (set.has(r.id)) { r.used = now(); r.hits++; any = true; }
      if (any) save();
    },
    // One more turn in this app (SPEC §11.6): its row is made on the first one; the level follows the count unless pinned.
    countTurn(key, name = '') {
      key = appKey(key);
      if (!key) return null;
      let r = rows.find(x => x.kind === 'app' && x.app === key);
      if (!r) { store.add({ kind: 'app', app: key, name, turns: 0, level: 'new' }); r = rows.find(x => x.kind === 'app' && x.app === key); }
      r.turns++;
      if (name) r.name = line(name, 40) || r.name;
      if (!r.pinned) r.level = levelFor(r.turns);
      save();
      return copy(r);
    },
  };
  return store;
}

// A synthetic store for --snapshot (SPEC §11.9), never the user's: 2 rules, 3 lessons (one failed its check), 2
// routes (one trusted) and 3 apps. Rows as add() takes them; checked stays.
function snapshotLearned(now = Date.now()) {
  const checked = result => ({ at: now - 3_600_000, result });
  return [
    { kind: 'rule', app: '', text: 'Always explain shortcuts.' },
    { kind: 'rule', app: 'winword', text: 'Never use the ribbon in Word, use shortcuts.' },
    { kind: 'lesson', app: 'winword', ask: 'save this as a pdf', wrong: 'click Save As', right: 'click Export', checked: checked('pass') },
    { kind: 'lesson', app: 'excel', ask: 'freeze the top row', wrong: 'click Split', right: 'click Freeze Panes', checked: checked('fail') },
    { kind: 'lesson', app: '', ask: 'mute the meeting', wrong: 'click the speaker icon', right: 'the microphone button', checked: checked('pass') },
    { kind: 'recipe', app: 'winword', goal: 'save as pdf', status: 'trusted', runs: 4, clean: 4, fails: 0,
      steps: [{ kind: 'click', label: 'click File' }, { kind: 'click', label: 'click Export' }, { kind: 'click', label: 'click Create PDF/XPS' }] },
    { kind: 'recipe', app: 'excel', goal: 'add a filter to this table', status: 'draft', runs: 1, clean: 1, fails: 0,
      steps: [{ kind: 'click', label: 'click Data' }, { kind: 'click', label: 'click Filter' }] },
    { kind: 'app', app: 'winword', name: 'Word', turns: 72, level: 'expert' },
    { kind: 'app', app: 'excel', name: 'Excel', turns: 31, level: 'familiar' },
    { kind: 'app', app: 'chrome', name: 'Chrome', turns: 6, level: 'familiar', pinned: true },
  ];
}

module.exports = { createLearned, snapshotLearned, similar, credentialValue, pendingStep, replacedRight, pickLearned, learnedBlock, promote, levelFor, appFrom, mergeTarget, recipeFrom, recipeUpdate, shotsToPrune, SHOT_MAX, SHOT_DAYS, MAX, BLOCK_MAX, HEADER };
