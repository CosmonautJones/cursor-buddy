// Pure panel helpers (no DOM). Loaded by panel.html and by node tests.
(function () {
  // Act-loop turns are stored as '(continuing) <goal>' entries; Recent shows them folded into the request that
  // started them: one entry with Buddy's latest line and the number of steps it took.
  const CONTINUING = /^\(continuing\)\s*/;
  function foldHistory(items) {
    const out = [];
    for (const h of items || []) {
      const user = String(h.user ?? ''), assistant = String(h.assistant ?? '');
      const last = out[out.length - 1];
      if (CONTINUING.test(user) && last) {
        if (assistant) last.assistant = assistant;
        last.steps += 1;
        continue;
      }
      out.push({ user: user.replace(CONTINUING, ''), assistant, at: h.at, steps: 1 });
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

  const api = { foldHistory, middleTruncate, modelName, sentenceCase };
  globalThis.PanelView = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
