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
  // (boardVisible) whenever there are tasks; '' when hidden. board: counts {running, queued, done, failed}.
  function boardText(board, boardVisible) {
    const b = board || {}, n = k => Number(b[k]) || 0;
    if (!n('running') && !(boardVisible && (n('queued') || n('done') || n('failed')))) return '';
    const parts = [['running', 'running'], ['queued', 'queued'], ['done', 'done'], ['failed', 'failed']].filter(([k]) => n(k)).map(([k, w]) => `${n(k)} ${w}`);
    return `⚙ ${parts.join(' · ')}`;
  }

  globalThis.wrapLines = wrapLines;
  globalThis.buddyWanted = buddyWanted;
  globalThis.boardText = boardText;
  if (typeof module !== 'undefined') module.exports = { wrapLines, buddyWanted, boardText };
})();
