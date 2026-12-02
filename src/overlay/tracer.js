// Tracer: the user's own orange ink. While push-to-talk is held main turns this overlay's mouse input
// on ('ink-mode'); a left-drag draws live and is sent to main as one stroke on pointerup. Loaded after
// layout.js and before overlay.js, which calls buddyTracer.draw each frame.
(function () {
  const ORANGE = '#f97316';
  const { smoothPath } = buddyLayout;
  let on = false, strokes = [], cur = null, fadeAt = 0;

  function finish() {
    if (!cur) return;
    if (cur.length > 1) buddy.send('ink-stroke', { points: cur.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]) });
    cur = null;
  }
  const clear = () => { strokes = []; cur = null; fadeAt = 0; };

  buddy.on('ink-mode', m => { on = !!m?.on; document.body.style.cursor = on ? 'crosshair' : ''; if (!on) finish(); });
  buddy.on('ink-clear', clear);
  buddy.on('caption-clear', clear); // a new confirmed press
  buddy.on('marks-clear', () => { if (strokes.length && !fadeAt) fadeAt = performance.now() + 1500; });

  addEventListener('pointerdown', e => {
    if (!on || e.button !== 0) return;
    cur = [[e.clientX, e.clientY]]; strokes.push(cur); fadeAt = 0;
  });
  addEventListener('pointermove', e => {
    if (!cur) return;
    const list = e.getCoalescedEvents?.();
    for (const c of list?.length ? list : [e]) {
      const [lx, ly] = cur[cur.length - 1];
      if (Math.hypot(c.clientX - lx, c.clientY - ly) >= 1.5) cur.push([c.clientX, c.clientY]);
    }
  });
  addEventListener('pointerup', e => { if (e.button === 0) finish(); });
  addEventListener('pointercancel', finish);
  // While listening the overlay takes the mouse; right-click and the wheel are swallowed.
  addEventListener('contextmenu', e => e.preventDefault());

  window.buddyTracer = {
    active: () => on || strokes.length > 0, // overlay.js keeps drawing at full rate while this is true
    draw(g, now) {
      if (!strokes.length) return;
      const a = fadeAt ? 1 - Math.max(0, Math.min(1, (now - fadeAt) / 350)) : 1;
      if (a <= 0) return clear();
      g.save(); g.globalAlpha = a; g.lineCap = 'round'; g.lineJoin = 'round';
      const path = () => { g.beginPath(); for (const s of strokes) smoothPath(g, s); };
      g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 7.5; path(); g.stroke();
      g.strokeStyle = ORANGE; g.lineWidth = 4; g.shadowColor = 'rgba(249,115,22,0.45)'; g.shadowBlur = 6; path(); g.stroke();
      g.restore();
    },
  };
})();
