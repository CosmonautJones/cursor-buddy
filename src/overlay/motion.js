// Motion helpers for the overlay (SPEC §9.5). Pure: loaded by overlay.html before overlay.js and required by tests.
(function () {
  // One step of a damped spring (semi-implicit Euler) on a scalar {x, v}: dt in seconds, clamped to 1/30 s so a
  // dropped frame never overshoots. k stiffness, c damping (theme.motion.spring is {k: 170, c: 26}: ~380 ms, no bounce).
  function springStep(state, target, dt, k, c) {
    const h = Math.max(0, Math.min(dt, 1 / 30));
    const v = state.v + (-k * (state.x - target) - c * state.v) * h;
    return { x: state.x + v * h, v };
  }

  // At rest: close enough that snapping to the target is invisible.
  const settled = (state, target, eps = 1) => Math.abs(state.x - target) < eps && Math.abs(state.v) < eps * 20;

  // Idle breath: scale 1 -> 1.025 -> 1 over 4 s (t in ms), eased like a sine.
  const breath = t => 1 + 0.0125 * (1 - Math.cos((2 * Math.PI * t) / 4000));

  // Envelope follower for the listening bars: 40 ms attack, 160 ms release (dt in ms).
  function follow(prev, level, dt) {
    const tau = level > prev ? 40 : 160;
    return prev + (level - prev) * (1 - Math.exp(-Math.max(0, dt) / tau));
  }

  const api = { springStep, settled, breath, follow };
  globalThis.buddyMotion = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
