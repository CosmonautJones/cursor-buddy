// Pure overlay helpers (no DOM), loaded before overlay.js and required by tests.
(function () {
  // Greedy word wrap; words wider than maxW are split by character. Keeps the last maxLines lines; when
  // earlier ones are dropped the first kept line starts with '…' at a word boundary, so it never reads as
  // the start of the text. balance: split the last two lines' words so they are about the same width (no
  // one-word widow like "it.").
  function wrapLines(measure, text, maxW, maxLines, { balance = false } = {}) {
    const lines = [], fresh = []; // fresh[i]: line i starts at a word boundary
    let line = '', lineFresh = true;
    const push = (l, f) => { lines.push(l); fresh.push(f); };
    for (let word of String(text || '').split(/\s+/).filter(Boolean)) {
      let wordFresh = true;
      while (measure(word) > maxW && word.length > 1) {
        if (line) { push(line, lineFresh); line = ''; }
        let n = word.length - 1;
        while (n > 1 && measure(word.slice(0, n)) > maxW) n--;
        push(word.slice(0, n), wordFresh); word = word.slice(n); wordFresh = false;
      }
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next) > maxW) { push(line, lineFresh); line = word; lineFresh = wordFresh; }
      else { if (!line) lineFresh = wordFresh; line = next; }
    }
    if (line) push(line, lineFresh);
    const n = lines.length;
    if (balance && n >= 2 && fresh[n - 2] && fresh[n - 1]) {
      const words = `${lines[n - 2]} ${lines[n - 1]}`.split(' ');
      let best = null, bestW = Infinity;
      for (let k = words.length - 1; k >= 1; k--) { // ties keep the longer first line
        const a = words.slice(0, k).join(' '), b = words.slice(k).join(' '), w = Math.max(measure(a), measure(b));
        if (measure(a) <= maxW && measure(b) <= maxW && w < bestW) { best = [a, b]; bestW = w; }
      }
      if (best) { lines[n - 2] = best[0]; lines[n - 1] = best[1]; }
    }
    if (lines.length <= maxLines) return lines;
    let i = lines.length - maxLines;
    while (i < lines.length - 1 && !fresh[i] && !lines[i].includes(' ')) i++; // skip pieces of a split word
    const kept = lines.slice(i);
    let first = kept[0];
    if (!fresh[i]) first = first.slice(first.indexOf(' ') + 1); // drop a split word's tail
    while (measure(`… ${first}`) > maxW && first.length > 1) first = first.includes(' ') ? first.slice(first.indexOf(' ') + 1) : first.slice(1);
    kept[0] = `… ${first}`;
    return kept;
  }

  // Transient buddy: should the body be shown? quietSince = last time anything was going on.
  function buddyWanted({ alwaysShow, mode, target, flight, caption, hint, lesson, quietSince, now }) {
    if (alwaysShow || hint || lesson || mode !== 'idle' || target || flight || caption) return true;
    return now - quietSince < 1000;
  }

  // The agent strip by the buddy: '⚙ 2 running · 1 queued · 1 done'. Shown while a task runs, and in Dev mode
  // (boardVisible) whenever there are tasks; '' when hidden. board: counts {running, queued, done, failed, needs}; blocked or
  // needs-you tasks (needs) always show, since they wait on the user.
  function boardText(board, boardVisible) {
    const b = board || {}, n = k => Number(b[k]) || 0;
    if (!n('running') && !n('needs') && !(boardVisible && (n('queued') || n('done') || n('failed')))) return '';
    const parts = [['running', 'running'], ['needs', 'waiting on you'], ['queued', 'queued'], ['done', 'done'], ['failed', 'failed']].filter(([k]) => n(k)).map(([k, w]) => `${n(k)} ${w}`);
    return `⚙ ${parts.join(' · ')}`;
  }

  // Caption <-> mark linking (SPEC §10.7): the span of a caption phrase that names a mark's label -> [start, end)
  // or null. The whole label (case-insensitive) first, else its longest word of 3+ letters that is not a stop word;
  // always as whole words, never inside another word ("Send" does not tint "Sender").
  const STOP = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'your', 'you', 'are', 'its', 'into', 'then', 'here', 'there', 'what', 'when', 'how', 'not', 'all', 'one', 'out', 'can', 'now', 'them', 'they', 'our', 'has', 'have', 'was', 'were', 'but', 'too', 'very']);
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const whole = (text, w) => {
    const m = new RegExp(`(^|[^\\p{L}\\p{N}])(${esc(w)})(?![\\p{L}\\p{N}])`, 'iu').exec(text);
    return m ? [m.index + m[1].length, m.index + m[1].length + m[2].length] : null;
  };
  function tintSpan(phrase, label) {
    const text = String(phrase || ''), l = String(label || '').trim();
    if (!text || !l) return null;
    const all = whole(text, l);
    if (all) return all;
    const words = (l.match(/[\p{L}\p{N}']+/gu) || []).filter(w => w.replace(/'/g, '').length >= 3 && !STOP.has(w.toLowerCase()));
    for (const w of words.sort((a, b) => b.length - a.length)) { const s = whole(text, w); if (s) return s; } // stable: ties keep label order
    return null;
  }

  // Wrapped caption lines (wrapLines of text, every line a substring of it, the first maybe led by '… ') cut into
  // runs by tint spans [{start, end, color}] -> per line [{t, color}] (color null = untinted).
  function spanRuns(lines, text, spans) {
    let from = 0;
    return lines.map(line => {
      const lead = line.startsWith('… ') ? '… ' : '', body = line.slice(lead.length), at = text.indexOf(body, from);
      if (at < 0 || !spans.length) return [{ t: line, color: null }];
      from = at + body.length;
      const cuts = new Set([0, body.length]);
      for (const s of spans) for (const c of [s.start - at, s.end - at]) if (c > 0 && c < body.length) cuts.add(c);
      const xs = [...cuts].sort((a, b) => a - b), runs = lead ? [{ t: lead, color: null }] : [];
      for (let i = 1; i < xs.length; i++) {
        const a = at + xs[i - 1], b = at + xs[i], s = spans.find(x => x.start <= a && x.end >= b);
        const t = body.slice(xs[i - 1], xs[i]), color = s ? s.color : null, last = runs[runs.length - 1];
        if (last && last.color === color) last.t += t; else runs.push({ t, color });
      }
      return runs;
    });
  }

  globalThis.wrapLines = wrapLines;
  globalThis.buddyWanted = buddyWanted;
  globalThis.boardText = boardText;
  globalThis.tintSpan = tintSpan;
  globalThis.spanRuns = spanRuns;
  if (typeof module !== 'undefined') module.exports = { wrapLines, buddyWanted, boardText, tintSpan, spanRuns };
})();
