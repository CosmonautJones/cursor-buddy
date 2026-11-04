// Design tokens for the canvas overlay: the same values as src/ui/tokens.css (dark set; the overlay sits
// over any background, so it always draws ink plates with paper text). Loaded first by overlay.html and
// required by tests and scripts.
(function () {
  const THEME = {
    ink: '#1F1F1F', paper: '#F9F9F9', plate: 'rgba(31,31,31,0.92)', muted: '#A3A3A3', line: '#3A3A3A',
    text: '#F2F2F2', faint: '#6E6E6E', hairline: 'rgba(255,255,255,0.08)',
    accent: '#3A8DFF', success: '#30D080', danger: '#FF6666', userInk: '#F97316',
    levels: { look: '#6E6E6E', ask: '#A3A3A3', plan: '#3A8DFF', auto: '#3A8DFF' }, // one hue: faint, muted, accent (plan a double ring)
    shadow: 'rgba(0,0,0,0.45)',
    // Layered shadows as canvas passes ({y, blur, color}), same as --shadow-1 / --shadow-2.
    shadows: {
      1: [{ y: 1, blur: 2, color: 'rgba(0,0,0,0.20)' }, { y: 2, blur: 8, color: 'rgba(0,0,0,0.18)' }],
      2: [{ y: 1, blur: 3, color: 'rgba(0,0,0,0.24)' }, { y: 12, blur: 32, color: 'rgba(0,0,0,0.32)' }],
    },
    radius: { xs: 6, s: 8, m: 12, l: 16, full: 999 },
    space: [0, 4, 8, 12, 16, 24, 32], // space[n] = --space-n
    // [size, lineHeight, weight]; Display face at 20 px and up.
    type: { display: [28, 34, 600], title: [20, 26, 600], headline: [15, 20, 600], body: [13, 18, 400], overlayBody: [14, 20, 400], caption: [12, 16, 400], footnote: [11, 14, 400] },
    motion: { fast: 120, base: 200, slow: 320, out: 140, spring: { k: 170, c: 26 }, springSoft: { k: 120, c: 20 } },
    // The one overlay plate (labels, pills, cards, captions, tracker, board strip): r-m, padding 8/12.
    overlayPlate: { fill: 'rgba(44,44,46,0.90)', highlight: 'rgba(255,255,255,0.06)', edge: 'rgba(255,255,255,0.14)', padY: 8, padX: 12 },
    font: '"Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif',
    fontDisplay: '"Segoe UI Variable Display", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif',
    mono: '"Cascadia Mono", "Segoe UI Symbol", Consolas, monospace',
  };
  globalThis.buddyTheme = THEME;
  if (typeof module !== 'undefined') module.exports = THEME;
})();
