// Pure panel helpers (no DOM). Loaded by panel.html and by node tests.
(function () {
  // Act-loop turns are stored as '(continuing) <goal>' entries; Recent shows them folded into the request that
  // started them: one entry with Buddy's latest line, every step's line (`lines`) and the number of steps it took.
  // The entry keeps the request's own fields (id, raw…); status and error come from its latest step.
  const CONTINUING = /^\(continuing\)\s*/;
  function foldHistory(items) {
    const out = [];
    for (const h of items || []) {
      const user = String(h.user ?? ''), assistant = String(h.assistant ?? '');
      const last = out[out.length - 1];
      if (CONTINUING.test(user) && last) {
        if (assistant) last.assistant = assistant;
        last.steps += 1;
        last.lines.push(assistant);
        for (const k of ['status', 'error']) { if (h[k] !== undefined) last[k] = h[k]; else delete last[k]; }
        if (h.raw) last.raw = [last.raw, h.raw].filter(Boolean).join('\n\n');
        continue;
      }
      out.push({ ...h, user: user.replace(CONTINUING, ''), assistant, steps: 1, lines: [assistant] });
    }
    return out;
  }

  // 'C:\Users\Travis\Documents\Agent Collaboration Vault' -> 'C:\Users\…\Agent Collaboration Vault': the end of
  // a path says the most, so the last folder stays whole when it fits.
  function middleTruncate(text, max = 34) {
    const s = String(text ?? '');
    if (s.length <= max) return s;
    const cut = s.search(/[\\/][^\\/]*$/);
    const tail = cut > 0 ? s.slice(cut) : '';
    if (tail && tail.length <= max - 4) return `${s.slice(0, max - 1 - tail.length)}…${tail}`;
    const head = Math.ceil((max - 1) / 2);
    return `${s.slice(0, head)}…${s.slice(s.length - (max - 1 - head))}`;
  }

  // 'gpt-6.1-sol' -> '6.1 Sol': the plan's model ids as a person reads them (anything else stays as it is).
  function modelName(id) {
    const m = /^gpt-(\d+(?:\.\d+)?)(?:-(.+))?$/i.exec(String(id ?? ''));
    if (!m) return String(id ?? '');
    return [m[1], ...(m[2] || '').split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1))].join(' ');
  }
  // First letter up: task titles arrive lowercase ('tidy the notes folder').
  const sentenceCase = s => { const t = String(s ?? ''); return t ? t[0].toUpperCase() + t.slice(1) : t; };

  // Learned tab (SPEC §11.9). A lesson as one line: "In Word: not Save As → Export" ('Not …' when it holds
  // everywhere). A plain click reads as its target, the way the action pill says it. names: app key -> name.
  const target = s => String(s ?? '').replace(/^click\s+/i, '');
  const appName = (key, names = {}) => names[key] || sentenceCase(key);
  function lessonLine(r, names = {}) {
    const what = `not ${target(r.wrong)}${r.right ? ` → ${target(r.right)}` : ''}`;
    return r.app ? `In ${appName(r.app, names)}: ${what}` : sentenceCase(what);
  }
  const runs = n => `${n} run${n === 1 ? '' : 's'}`;
  const recipeBadge = r => (r.status === 'trusted' ? `Trusted · ${runs(r.clean)}` : `Learning · ${runs(r.clean)}`);
  const appLevelLabel = level => ({ new: 'New', familiar: 'Familiar', expert: 'Expert' })[level] || 'New';
  // The self-check result line over the lessons' last checks: "8 of 9 lessons hold" ('' before any check). A
  // lesson holds unless it failed (unknown: nothing wrong was repeated).
  function checkLine(rows) {
    const checked = (rows || []).filter(r => r.kind === 'lesson' && r.checked);
    if (!checked.length) return '';
    const held = checked.filter(r => r.checked.result !== 'fail').length;
    return `${held} of ${checked.length} lesson${checked.length === 1 ? '' : 's'} hold${checked.length === 1 ? 's' : ''}`;
  }

  // The access levels in plain words: what Buddy may do on its own at each one (src/policy.js decide), and the
  // guardrail that holds at all of them (policy.riskOf, typeRefusal). Shown under the Access picker.
  const ACCESS_HELP = {
    look: { name: 'Look only', text: 'Buddy points, draws and talks. It never clicks, types or starts agents.' },
    ask: { name: 'Ask every action', text: 'Buddy shows each click, keypress and agent task first and waits for Enter or “yes”. Esc stops.' },
    plan: { name: 'Ask once per task', text: 'Buddy shows its plan first, and one OK lets it do those steps. Steps off the plan and agent tasks still ask.' },
    auto: { name: 'Autopilot', text: 'Buddy acts and starts agents without asking, showing each step as it happens. Esc stops.' },
  };
  const ACCESS_ALWAYS = 'At every level, sending, deleting, paying, installing, security changes and discarding work ask first, and Buddy never types into password fields.';
  const accessHelp = level => (ACCESS_HELP[level] ? `${ACCESS_HELP[level].name}: ${ACCESS_HELP[level].text}` : '');

  // Agent providers (src/agents.js BACKENDS): the card's name for each, and what the Settings choice means.
  const PROVIDER_NAMES = { codex: 'ChatGPT', claude: 'Claude Code', local: 'Local model' };
  const providerName = id => PROVIDER_NAMES[id] || String(id || 'ChatGPT');
  // check: { found, error } from claude:check, { ok, models, error } from local-model:check, or null while unknown.
  // s: settings (the local model's name, so the note can say whether the server has it).
  // Task board order and folding: running, then what waits on the user (blocked, needs you, unless already followed
  // up: then its newer attempt is what matters), queued, then ended tasks newest first. Past `limit` ended tasks the rest fold behind "Show older", except one still waiting on the
  // user (a worktree to merge or discard, an undo copy to keep or undo) or one `keep(t)` says is open.
  const BOARD_ORDER = { running: 0, 'needs-you': 1, blocked: 1, queued: 2, done: 3, failed: 3, cancelled: 3 };
  function boardList(tasks, limit = Infinity, keep = () => false) {
    const followed = new Set(tasks.map(t => t.parentId).filter(Boolean));
    const rank = t => (followed.has(t.id) ? 3 : BOARD_ORDER[t.status] ?? 3);
    const sorted = tasks.slice().reverse().sort((a, b) => rank(a) - rank(b));
    let ended = 0;
    const shown = sorted.filter(t => rank(t) < 3 || keep(t) || ((t.worktree || t.snapshot?.dir) && !t.resolved) || ++ended <= limit);
    return { shown, older: sorted.length - shown.length };
  }
  // The part of providerHelp that is a problem (shown in red), or ''.
  function providerProblem(id, check = null) {
    if (id === 'local' && check && !check.ok) return `The model server didn't answer: ${check.error}.`;
    if (id === 'claude' && check && !check.found) return "Claude Code isn't installed on this PC, so its tasks will fail.";
    return '';
  }
  function providerHelp(id, check = null, s = {}) {
    if (id === 'local') {
      const what = 'Tasks run in the same sandbox as ChatGPT, with the same folder, network and approval rules, but the model runs on your own server (Ollama or LM Studio, Responses API). Nothing is sent to ChatGPT and no key is used. Small local models often miss steps on real coding work, so Buddy reviews their results like any other. It needs the Codex CLI, but no ChatGPT sign-in.';
      if (!check) return `${what} Press Check to see whether the server answers.`;
      if (!check.ok) return `${providerProblem(id, check)} ${what}`;
      const has = s.localModel && check.models?.includes(s.localModel);
      return `${check.models?.length ? `The server has ${check.models.length} model${check.models.length === 1 ? '' : 's'}${s.localModel ? has ? `, including ${s.localModel}` : `, but not ${s.localModel}` : ''}.` : 'The server answered but listed no models.'} ${what}`;
    }
    if (id !== 'claude') return 'New tasks run on ChatGPT through your Codex sign-in, sandboxed to the folder.';
    const what = 'Claude Code only reads and edits files in the folder: no commands, tests or internet, whatever Allow network says. It uses your own claude sign-in and Claude plan; Buddy never sees a key.';
    return check && !check.found ? `${providerProblem(id, check)} ${what}` : what;
  }
  const api = { PROVIDER_NAMES, providerName, providerHelp, providerProblem, boardList, ACCESS_HELP, ACCESS_ALWAYS, accessHelp, foldHistory, middleTruncate, modelName, sentenceCase, lessonLine, recipeBadge, appLevelLabel, appName, checkLine };
  globalThis.PanelView = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
