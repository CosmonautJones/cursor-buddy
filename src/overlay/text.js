// Pure overlay helpers (no DOM), loaded before overlay.js and required by tests.
(function () {
  // Greedy word wrap; words wider than maxW are split by character. Keeps the last maxLines lines.
  function wrapLines(measure, text, maxW, maxLines) {
    const lines = [];
    let line = '';
    for (let word of String(text || '').split(/\s+/).filter(Boolean)) {
      while (measure(word) > maxW && word.length > 1) {
        if (line) { lines.push(line); line = ''; }
        let n = word.length - 1;
        while (n > 1 && measure(word.slice(0, n)) > maxW) n--;
        lines.push(word.slice(0, n)); word = word.slice(n);
      }
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next) > maxW) { lines.push(line); line = word; } else line = next;
    }
    if (line) lines.push(line);
    return lines.slice(-maxLines);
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
