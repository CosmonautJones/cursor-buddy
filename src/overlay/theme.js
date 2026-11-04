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
    // Drawings only (SPEC §10.2, §10.5): cased ink in meaning colours. Never userInk (the user's orange ink).
    marks: {
      core: 5, thin: 3.5, casing: 6, casingColor: '#FFFFFF', shadow: { color: 'rgba(0,0,0,0.22)', blur: 8, y: 3 },
      tones: { accent: '#3A8DFF', ok: '#30D080', no: '#FF6666', warn: '#FFB224', tip: '#FFB224' },
      cats: ['#A78BFA', '#2DD4BF', '#F472B6', '#94A3B8'], // region / compare colours, in order: violet, teal, pink, slate (never the accent: blue only means "look here")
      highlight: { fill: 'rgba(255,214,10,0.24)', bar: '#E0A800' }, // the bar a deeper marker gold: yellow on white has too little contrast
      spot: { dim: 'rgba(10,10,12,0.40)', radius: 14, feather: 24, rim: 'rgba(255,255,255,0.5)' }, // rim: 2 px around the hole (finds it on dark screens)
      dash: [10, 8],
      badge: { r: 15, outline: 2.5, ring: 2.5, gap: 3, font: 16 }, // 30 px ink disc, paper outline, tone ring 3 px outside
      stamp: { r: 17, outline: 3, angle: -8, from: -14 }, // lands rotating -14 -> -8 deg, scale 0.6 -> 1
      dots: [0.01, 10], // a dotted line (round caps): link connectors, lens leaders, links back
      leader: { w: 2.5, casing: 4 }, // callout / lens leaders: a lighter cased line
      callout: { ring: 11, maxW: 300 },
      lens: { radius: 18, frame: 8, rim: 4 },
      link: { alpha: 0.35, max: 2, busy: 6 }, // diagram links back to on-screen marks (at most `busy` busy cells crossed)
      pin: { r: 7, outline: 3 },
      head: 20, wobble: [0.8, 1.5], pad: 24, // arrow head length; seeded wobble amplitude; bitmap margin
      card: { fill: 'rgba(44,44,46,0.985)', radius: 16, edgeLabel: '#C9C9C9', maxW: 560, maxH: 420 },
      motion: { recede: 0.55, recedeMs: 300, pulseMs: 450, fadeMs: 350, calmMs: 150, headMs: 120, staggerMin: 120, staggerMax: 600 },
      live: 8, cap: 12, // live: the per-answer mark limit (prompt LIMITS.marks); region fills, braces, sketches and the spotlight don't count
    },
  };
  globalThis.buddyTheme = THEME;
  if (typeof module !== 'undefined') module.exports = THEME;
})();
