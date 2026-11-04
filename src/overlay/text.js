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

  globalThis.wrapLines = wrapLines;
  globalThis.buddyWanted = buddyWanted;
  if (typeof module !== 'undefined') module.exports = { wrapLines, buddyWanted };
})();
