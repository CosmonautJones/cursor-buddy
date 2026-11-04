// Design tokens for the canvas overlay: the same values as src/ui/tokens.css (dark set; the overlay sits
// over any background, so it always draws ink plates with paper text). Loaded first by overlay.html and
// required by tests and scripts.
(function () {
  const THEME = {
    ink: '#1F1F1F', paper: '#F9F9F9', plate: 'rgba(31,31,31,0.92)', muted: '#A3A3A3', line: '#3A3A3A',
    accent: '#3A8DFF', success: '#30D080', danger: '#FF6666', userInk: '#F97316',
    levels: { look: '#9AA0A6', ask: '#3A8DFF', plan: '#A78BFA', auto: '#FFB224' },
    shadow: 'rgba(0,0,0,0.45)',
    radius: { s: 6, m: 10, l: 14 },
    motion: { fast: 120, base: 200, slow: 320 },
    font: '"Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif',
    mono: '"Cascadia Mono", "Segoe UI Symbol", Consolas, monospace',
  };
  globalThis.buddyTheme = THEME;
  if (typeof module !== 'undefined') module.exports = THEME;
})();
