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

  // Drawings (SPEC §10.5). Cumulative lengths along a polyline [[x, y], ...]: [0, l1, l1 + l2, ...].
  function polyLengths(pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return cum;
  }

  // The first t (0..1) of a polyline by length; the last point is interpolated (the pen's head).
  function partialPolyline(pts, t, cum = polyLengths(pts)) {
    if (pts.length < 2 || t >= 1) return pts.slice();
    const want = cum[cum.length - 1] * Math.max(0, t), out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      if (cum[i] < want) { out.push(pts[i]); continue; }
      const seg = cum[i] - cum[i - 1], f = seg ? (want - cum[i - 1]) / seg : 0;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]);
      break;
    }
    return out;
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // Constant pen speed: a stroke of len px draws in 280-750 ms.
  const drawMs = len => clamp(220 + 0.55 * len, 280, 750);
  // Staged reveal: mark i of n in a segment of segMs audio shows at this delay (ms). The upper clamp is 600 so
  // three marks in a 3 s sentence land at 0, 600 and 1200 ms (the SPEC §10.5 example); no audio: the 120 ms floor.
  const stagger = (i, n, segMs, lo = 120, hi = 600) => i * clamp((0.6 * (segMs || 0)) / Math.max(1, n), lo, hi);
  const easeOutQuint = t => 1 - Math.pow(1 - clamp(t, 0, 1), 5);

  // Uniform Catmull-Rom through pts, k samples per span (the waypoints stay on the curve).
  function catmullRom(pts, k = 12) {
    if (pts.length < 3) return pts.slice();
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      for (let j = 1; j <= k; j++) {
        const t = j / k, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    return out;
  }

  // One pulse when a stroke finishes: 0 -> 1 -> 0 over ms (fast rise, soft spring-like settle); t in ms.
  function pulse(t, ms = 450) {
    const u = t / ms;
    return u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * Math.pow(u, 0.6));
  }

  const api = { springStep, settled, breath, follow, polyLengths, partialPolyline, drawMs, stagger, easeOutQuint, catmullRom, pulse };
  globalThis.buddyMotion = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
