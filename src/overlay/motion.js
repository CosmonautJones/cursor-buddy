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

  // Centripetal Catmull-Rom through pts, k samples per span: the waypoints stay on the curve and a route that
  // doubles back makes a rounded turn, never a loop or a cusp (the uniform form overshoots there).
  function catmullRom(pts, k = 12) {
    if (pts.length < 3) return pts.slice();
    const out = [pts[0]], n = pts.length;
    const ext = (a, b) => [2 * a[0] - b[0], 2 * a[1] - b[1]]; // mirrored end points
    const knot = (a, b) => Math.max(1e-3, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const lerp = (a, b, ta, tb, t) => { const u = (t - ta) / (tb - ta); return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]; };
    for (let i = 0; i < n - 1; i++) {
      const p1 = pts[i], p2 = pts[i + 1], p0 = pts[i - 1] || ext(p1, p2), p3 = pts[i + 2] || ext(p2, p1);
      const t0 = 0, t1 = knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
      for (let j = 1; j <= k; j++) {
        const t = t1 + (t2 - t1) * (j / k);
        const A1 = lerp(p0, p1, t0, t1, t), A2 = lerp(p1, p2, t1, t2, t), A3 = lerp(p2, p3, t2, t3, t);
        const B1 = lerp(A1, A2, t0, t2, t), B2 = lerp(A2, A3, t1, t3, t);
        out.push(j === k ? p2.slice() : lerp(B1, B2, t1, t2, t));
      }
    }
    return out;
  }

  // One pulse when a stroke finishes: 0 -> 1 -> 0 over ms (fast rise, soft spring-like settle); t in ms.
  function pulse(t, ms = 450) {
    const u = t / ms;
    return u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * Math.pow(u, 0.6));
  }

  // A spring from 0 to 1 at t ms (k, c as theme.motion.springSoft): stamps land with it. Integrated in 1/120 s steps.
  function springIn(t, k = 120, c = 20) {
    let s = { x: 0, v: 0 };
    for (let i = 0, n = Math.min(240, Math.floor(Math.max(0, t) / (1000 / 120))); i < n; i++) s = springStep(s, 1, 1 / 120, k, c);
    return s.x;
  }

  // Gesture demo (SPEC §10.7): the buddy, already at the path's start, presses (150 ms), glides along it at 260 px/s
  // (900-2200 ms), releases (150 ms) and holds (400 ms). Phase start times in ms from the press.
  function demoTimeline(pts) {
    const cum = polyLengths(pts || []), len = cum[cum.length - 1] || 0;
    const press = 150, glide = Math.round(clamp((len / 260) * 1000, 900, 2200)), release = 150, hold = 400;
    return { len, press, glide, release, hold, glideAt: press, releaseAt: press + glide, holdAt: press + glide + release, total: press + glide + release + hold };
  }
  // The point a fraction t (0..1, by length) along a polyline.
  const alongPath = (pts, t, cum) => { const p = partialPolyline(pts, clamp(t, 0, 1), cum); return p[p.length - 1].slice(); };
  // Where a demo is el ms after its press: phase, u (glide progress 0..1, eased in and out: the trail and the
  // pointer share it) and down (0..1, how pressed the pointer is: scale 1 - 0.08 * down).
  function demoAt(tl, el) {
    const ease = x => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x, 0, 1));
    const u = ease((el - tl.glideAt) / tl.glide);
    if (el < tl.glideAt) return { phase: 'press', u: 0, down: clamp(el / tl.press, 0, 1) };
    if (el < tl.releaseAt) return { phase: 'glide', u, down: 1 };
    if (el < tl.holdAt) return { phase: 'release', u: 1, down: 1 - (el - tl.releaseAt) / tl.release };
    return { phase: el < tl.total ? 'hold' : 'done', u: 1, down: 0 };
  }

  const api = { springStep, settled, breath, follow, polyLengths, partialPolyline, drawMs, stagger, easeOutQuint, catmullRom, pulse, springIn, demoTimeline, alongPath, demoAt };
  globalThis.buddyMotion = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
