// Draws the buddy: a rounded dark pointer with a white outline (the cursor-set look, SPEC §8.3) that rides
// next to the cursor with a little monospace face showing its state, and glides off on a spring to point at
// things (SPEC §9.5). ASCII style draws a one-line figure (a small paper pointer then the face) on an ink plate.
// Every label, pill, card, caption, tracker and strip is one plate component (plate + pill below).
const canvas = document.getElementById('c');
const g = canvas.getContext('2d');
const T = buddyTheme, M = buddyMotion;
const OFFSET = { x: 22, y: 18 };
const REST = 0; // pointer angle at rest: tip up-left, like the system cursor

let dpr = 1, cursor = null, mode = 'idle', level = 0, levelAt = -Infinity, hint = '';
let flags = {}; // {blocked, acting, awaiting, teaching, agents, board} from main's 'state'
// Buddy body position, velocity and rotation; springs between "follow cursor" and "at target".
const body = { x: -100, y: -100, vx: 0, vy: 0, angle: REST, scale: 1, visible: false, fade: 1 };
let flight = null;   // {from, to, t0, back, fade, done}: to is null on the way back (it chases the cursor)
let target = null;   // {x, y, label, step, id, action}: action = flown to for a proposed action (ghost.js)
let releaseAt = 0;   // an action target lets the buddy go home at this time, unless another action comes first
let settings = { captions: true, alwaysShow: true, access: 'ask', mode: 'buddy', badge: 'B', motion: 'full', buddyStyle: 'cursor', boardVisible: false };
let plan = null;     // {title, steps, t0, leaveAt} while a plan waits for its one approval; or a text card {title, lines, foot, tone, t0}
let caption = null;  // {role, phrases: [{text, t0, tints}], updatedAt, hold, leaveAt}: one phrase per spoken segment
let ripples = [];    // gesture demo press/release rings: {x, y, t0, color}
let lesson = null;   // {state, goal, step, total, title, done[]} while a lesson runs
let steps = null;    // {done, total} during an Autopilot or approved-plan loop (step dots under the face)
let idleAt = 0, quietSince = -Infinity, bodyAlpha = 1, lastNow = 0;
let levelChangedAt = -Infinity, modeChangedAt = -Infinity, faceX = null, flipX = 1, flipY = 1, deepSince = 0, lastState = 'idle', capSide = 0, pillDX = 31;
const bars = new Array(5).fill(0), BAR_W = [0.55, 0.8, 1, 0.8, 0.55];
const CAPTION_HOLD = 6000, CAPTION_FADE = 400, OUT = T.motion.out, CAPTION_OUT = 160, AUTO_TAG_MS = 5000, RELEASE_MS = 700;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const calm = () => settings.motion === 'minimal' || reducedMotion.matches; // Focus mode or the OS setting: no loops, fades for flights
const UI = (px, w = '') => `${w} ${px}px ${T.font}`.trim(), MONO = (px, w = '') => `${w} ${px}px ${T.mono}`.trim();
const easeOut = p => 1 - Math.pow(1 - Math.max(0, Math.min(1, p)), 3);
const rgba = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
const bounds = () => ({ x: 8, y: 8, w: innerWidth - 16, h: innerHeight - 16 });

// Face glyphs the face font lacks render as tofu: checked once, swapped for ASCII stand-ins (faces.js SAFE).
const missingGlyphs = (() => {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d');
    const px = ch => { x.clearRect(0, 0, 32, 32); x.font = `24px ${T.mono}`; x.fillText(ch, 2, 26); return x.getImageData(0, 0, 32, 32).data.join(); };
    const none = px(String.fromCharCode(0xE000)); // a private-use char no font has
    return Object.keys(buddyFaces.SAFE).filter(ch => px(ch) === none);
  } catch { return []; }
})();

function resize() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
}
addEventListener('resize', resize); resize();

buddy.on('cursor', c => { cursor = c; });
buddy.on('state', s => {
  if (s.mode === 'idle' && mode !== 'idle') idleAt = performance.now();
  if ((s.hint || '') !== hint) for (const k of [...shownAt.keys()]) if (k.startsWith('u:')) shownAt.delete(k); // a new hint pops in again
  mode = s.mode; hint = s.hint || '';
  flags = { blocked: !!s.blocked, acting: !!s.acting, awaiting: !!s.awaiting, teaching: !!s.teaching, agents: s.agents || 0, board: s.board || null };
});
buddy.on('settings', s => {
  if (s.access && s.access !== settings.access) levelChangedAt = performance.now();
  if (s.mode && s.mode !== settings.mode) modeChangedAt = performance.now();
  settings = { ...settings, ...s };
  if (!settings.alwaysShow && bodyAlpha === 1 && mode === 'idle') bodyAlpha = 0;
});
// Phrase by phrase: an appended caption is the next phrase of the same answer.
buddy.on('caption', c => {
  if (!c || !c.text) return;
  const now = performance.now(), same = c.append && caption && !caption.leaveAt && caption.role === c.role;
  const ph = { text: String(c.text).replace(/\s+/g, ' ').trim(), t0: now, tints: [] }; // wrapLines lines are substrings of text
  const phrases = same ? [...caption.phrases, ph].slice(-4) : [ph];
  if (!same) unpop('caption');
  caption = { role: c.role, phrases, updatedAt: now, hold: c.hold || (same ? caption.hold : 0) };
});
buddy.on('caption-clear', () => { if (caption && !caption.leaveAt) caption.leaveAt = performance.now(); });
// Caption <-> mark linking (SPEC §10.7): as a mark shows, the words of the phrase being spoken that name it take the
// mark's colour, and keep it while that phrase shows. No transition (calm by design).
function tintCaption(label, color) {
  if (!caption || caption.leaveAt || caption.role !== 'buddy' || !label) return;
  const ph = caption.phrases[caption.phrases.length - 1], s = tintSpan(ph.text, label);
  if (s && !ph.tints.some(t => t.start < s[1] && s[0] < t.end)) ph.tints.push({ start: s[0], end: s[1], color });
}
buddy.on('lesson', l => { lesson = l; });
buddy.on('plan-pending', p => { unpop('plan'); plan = { ...p, t0: performance.now() }; });
buddy.on('action-clear', () => { if (plan && !plan.leaveAt) plan.leaveAt = performance.now(); });
buddy.on('steps', s => { steps = s && s.total > 0 ? s : null; });
buddy.on('level', v => { level = v; levelAt = performance.now(); });
buddy.on('point', p => pointAt({ ...p, step: p.step ?? buddyInk.stepFor(p.id) }));
buddy.on('mark-step', s => { if (target && target.id === s.id) target.step = s.step; });
buddy.on('point-clear', letGo);

function pointAt(p) {
  if (p.demo && calm()) p = { ...p, demo: null, arriveId: p.arriveId ?? p.demo.arriveId }; // calm: no glide, the arrival is at once
  const from = body.visible ? { x: body.x, y: body.y } : cursor ? { x: cursor.x + OFFSET.x, y: cursor.y + OFFSET.y } : { x: p.x, y: p.y };
  forgetPoint(true); releaseAt = 0;
  target = p; startFlight(from, { x: p.x, y: p.y }, false);
}
function letGo() {
  if (!target) return;
  target = null; releaseAt = 0; forgetPoint(true);
  if (cursor) startFlight({ x: body.x, y: body.y }, null, true);
  else flight = null;
}

function startFlight(from, to, back) {
  if (!body.visible) { body.x = from.x; body.y = from.y; body.vx = body.vy = 0; }
  flight = { from, to, t0: performance.now(), back, fade: calm(), done: false }; // reduced motion or Focus: a 150 ms fade instead
}

const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

function update(now, dt) {
  body.fade = 1;
  if (target?.action && releaseAt && now >= releaseAt) letGo();
  if (demoStep(now, dt)) return;
  const home = cursor && { x: cursor.x + OFFSET.x, y: cursor.y + OFFSET.y };
  if (flight) {
    const to = flight.back ? home : flight.to;
    if (!to) flight = null;
    else if (flight.fade) {
      const raw = Math.min(1, (now - flight.t0) / 150), p = raw < 0.5 ? flight.from : to;
      body.x = p.x; body.y = p.y; body.vx = body.vy = 0; body.fade = Math.abs(1 - 2 * raw); body.angle = REST; body.scale = 1;
      if (raw >= 1) { if (flight.back) flight = null; else flight.done = true; }
    } else {
      // 1/60 s substeps over the frame's time, so a slow frame rate never turns the flight into slow motion
      const { k, c } = T.motion.spring;
      let sx = { x: body.x, v: body.vx }, sy = { x: body.y, v: body.vy };
      for (let left = dt / 1000; left > 1e-6; left -= 1 / 60) {
        const h = Math.min(left, 1 / 60);
        sx = M.springStep(sx, to.x, h, k, c); sy = M.springStep(sy, to.y, h, k, c);
      }
      body.x = sx.x; body.vx = sx.v; body.y = sy.x; body.vy = sy.v;
      const speed = Math.hypot(body.vx, body.vy);
      // Tip first while it travels, back to rest as it lands; a slight lift in scale at speed.
      const want = speed > 250 ? wrapAngle(Math.atan2(body.vy, body.vx) - TIP_DIR) : REST;
      body.angle = wrapAngle(body.angle + wrapAngle(want - body.angle) * Math.min(1, dt / 70));
      body.scale = 1 + Math.min(0.12, speed / 12000);
      if (M.settled(sx, to.x, 3) && M.settled(sy, to.y, 3)) { if (flight.back) flight = null; else flight.done = true; } // the last px are a soft landing
      if (flight?.done && M.settled(sx, to.x) && M.settled(sy, to.y)) { body.x = to.x; body.y = to.y; body.vx = body.vy = 0; }
    }
    body.visible = true;
    if (flight) return;
  }
  if (target) { body.x = target.x; body.y = target.y; body.visible = true; return; }
  if (home) {
    if (!body.visible) { body.x = home.x; body.y = home.y; }
    // Springy follow so it feels alive but never lags far behind.
    body.x += (home.x - body.x) * 0.45; body.y += (home.y - body.y) * 0.45; body.vx = body.vy = 0;
    body.angle += (REST - body.angle) * 0.2; body.scale += (1 - body.scale) * 0.2;
    body.visible = true;
  } else body.visible = false;
}
const arrived = () => !flight || flight.done;

// Gesture demo (SPEC §10.7): once the buddy has landed on the path's start it presses (scale 0.92 + a 12 px ring
// ripple), glides along the path (motion.js demoAt: the trail in marks.js shares the same eased progress),
// releases (ripple), holds, then: 'home' flies back to the cursor (a demo arrow), 'start' back to the drag's start
// (an asked DRAG, its pill still waiting), 'end' stays on the drop point and tells main it may fire (flight-arrived).
// d: {pts, cum, tl, color, after, arriveId, t0}. Returns true while it drives the buddy.
function demoStep(now, dt) {
  const d = target?.demo;
  if (!d || (d.t0 == null && !(flight && flight.done && !flight.back))) return false;
  if (d.t0 == null) { d.t0 = now; flight = null; ripples.push({ x: d.pts[0][0], y: d.pts[0][1], t0: now, color: d.color }); }
  const el = now - d.t0, st = M.demoAt(d.tl, el), p = M.alongPath(d.pts, st.u, d.cum);
  if (st.phase !== 'press' && st.phase !== 'glide' && !d.released) { d.released = true; ripples.push({ x: p[0], y: p[1], t0: now, color: d.color }); }
  body.x = p[0]; body.y = p[1]; body.vx = body.vy = 0; body.visible = true;
  body.angle += (REST - body.angle) * Math.min(1, dt / 70); body.scale = 1 - 0.08 * st.down;
  if (st.phase !== 'done') return true;
  target.demo = null; body.scale = 1;
  if (d.after === 'end') { target.x = p[0]; target.y = p[1]; if (d.arriveId != null) buddy.send('flight-arrived', { id: d.arriveId }); }
  else if (d.after === 'start') startFlight({ x: body.x, y: body.y }, { x: target.x, y: target.y }, false);
  else letGo();
  return true;
}
// Starts a demo arrow's glide (marks.js): null when the buddy is busy elsewhere or calm (a plain arrow then).
// Returns the demo's state each frame: {phase: 'fly'|press|glide|release|hold|done, u, down}, or null once lost.
function startDemo({ pts, cum, color }) {
  if (calm() || target || !pts || pts.length < 2) return null;
  const d = { pts, cum: cum || M.polyLengths(pts), tl: M.demoTimeline(pts), color, after: 'home', t0: null };
  pointAt({ x: pts[0][0], y: pts[0][1], demo: d });
  return () => (target?.demo !== d && d.t0 == null ? null : d.t0 == null ? { phase: 'fly', u: 0, down: 0 } : target?.demo === d ? M.demoAt(d.tl, performance.now() - d.t0) : { phase: 'done', u: 1, down: 0 });
}
const demoing = () => !!target?.demo?.t0;
function drawRipples(now) {
  const d = target?.demo;
  if (d && d.t0 != null) { // pressed: a soft contact disc under the tip, so the hold reads while it glides
    const down = M.demoAt(d.tl, now - d.t0).down;
    if (down > 0) { g.save(); g.globalAlpha = 0.28 * down; g.fillStyle = d.color || T.accent; g.beginPath(); g.arc(body.x, body.y, 10, 0, Math.PI * 2); g.fill(); g.restore(); }
  }
  ripples = ripples.filter(r => now - r.t0 < 320);
  for (const r of ripples) {
    const u = (now - r.t0) / 320;
    g.save(); g.globalAlpha = 0.9 * (1 - u); g.strokeStyle = r.color || T.accent; g.lineWidth = 3;
    g.beginPath(); g.arc(r.x, r.y, 4 + 12 * easeOut(u), 0, Math.PI * 2); g.stroke(); g.restore();
  }
}

// The pointer: a short, fat, rounded triangle 24 px tall with its tip (the hotspot) at the origin.
const PTR = [[0, 0], [0, 24], [17, 16]], PTR_R = [1.6, 3.2, 3.2], PTR_C = [17 / 3, 40 / 3];
const TIP_DIR = Math.atan2(-PTR_C[1], -PTR_C[0]); // centroid -> tip at rest
// The triangle pushed out by d px on every side: with each corner radius grown by d, arcTo gives the exact offset curve.
function offsetTri(s, d) {
  const p = PTR.map(([a, b]) => [a * s, b * s]);
  if (!d) return p;
  const cx = PTR_C[0] * s, cy = PTR_C[1] * s;
  const normal = (a, b) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l;
    return nx * ((a[0] + b[0]) / 2 - cx) + ny * ((a[1] + b[1]) / 2 - cy) < 0 ? [-nx, -ny] : [nx, ny];
  };
  return p.map((v, i) => {
    const n1 = normal(p[(i + 2) % 3], v), n2 = normal(v, p[(i + 1) % 3]), k = d / (1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [v[0] + (n1[0] + n2[0]) * k, v[1] + (n1[1] + n2[1]) * k];
  });
}
function pointerPath(s = 1, d = 0) {
  const p = offsetTri(s, d);
  g.beginPath(); g.moveTo((p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2);
  for (let i = 1; i <= 3; i++) g.arcTo(p[i % 3][0], p[i % 3][1], p[(i + 1) % 3][0], p[(i + 1) % 3][1], PTR_R[i % 3] * s + d);
  g.closePath();
}
// Ink fill, 2.5 px paper outline, soft drop shadow.
// fx/fy -1: mirrored about the tip (near the right / bottom screen edge the body points inward).
function drawPointer(x, y, { scale = 1, angle = REST, alpha = 1, fx = 1, fy = 1 } = {}) {
  g.save(); g.translate(x, y); g.rotate(angle); g.scale(fx, fy); g.globalAlpha *= alpha; g.lineJoin = 'round';
  pointerPath(scale);
  g.shadowColor = T.shadow; g.shadowBlur = 6; g.shadowOffsetY = 2; g.fillStyle = T.ink; g.fill();
  g.shadowColor = 'transparent'; g.strokeStyle = T.paper; g.lineWidth = 2.5; g.stroke();
  g.restore();
}
// World position of a point given in pointer coordinates (mirrored with the pointer near an edge).
function onPointer(px, py, angle = body.angle, s = body.scale) {
  const c = Math.cos(angle), sn = Math.sin(angle);
  px *= flipX; py *= flipY;
  return { x: body.x + (px * c - py * sn) * s, y: body.y + (px * sn + py * c) * s };
}

// Label registry: every keyed label is placed once (avoiding other labels, badges, marks and the
// buddy) and keeps its spot until its mark or point goes away. Unkeyed bubbles (hints) are not stored.
const labels = new Map(); // key -> {text, rect}
const fading = []; // labels that went away, fading out over OUT ms: {rect, parts, t0}
// fade: true = the label fades out instead of vanishing (a point label, the action pill); 'move' = it is only
// being placed again (keeps its appear animation done).
const forget = (pred, fade = false) => {
  for (const k of [...labels.keys()]) {
    if (!pred(k)) continue;
    const l = labels.get(k);
    if (fade === true && l.text && !calm()) fading.push({ rect: l.rect, parts: JSON.parse(l.text), t0: performance.now() });
    labels.delete(k);
    if (fade !== 'move') unpop(k);
  }
};
const forgetPoint = fade => forget(k => k === 'point' || k === 'point-badge', fade);
const reserve = (key, rect) => { if (!labels.has(key)) labels.set(key, { text: '', rect }); };
const labelRects = () => [...labels.values()].map(l => l.rect);
window.buddyLabels = labelRects; // the preview counts overlaps from this
window.buddyLabelMap = () => Object.fromEntries([...labels].map(([k, l]) => [k, l.rect])); // and checks what sits on the target
let buddyBox = { x: -100, y: -100, w: 0, h: 0 }; // the buddy's footprint last frame: labels keep off it

// Appear: scale 0.96 -> 1 with a fade over ~220 ms, once per key until it is unpopped.
const shownAt = new Map();
function pop(key, now) {
  if (!shownAt.has(key)) shownAt.set(key, now);
  const e = calm() ? 1 : easeOut((now - shownAt.get(key)) / 220);
  return { a: e, s: 0.96 + 0.04 * e };
}
function unpop(key) { shownAt.delete(key); }
function popped(r, { a, s }, fn) {
  g.save(); g.globalAlpha *= a;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  g.translate(cx, cy); g.scale(s, s); g.translate(-cx, -cy);
  fn(); g.restore();
}

// The plate: rgba(28,28,30,.86) fill, r-m 12, layered shadow (--shadow-1, drawn as shadow-only passes so the
// fill stays translucent), a 1 px top highlight and a faint hairline edge for dark pages. No colored stripes.
function plate(x, y, w, h, r = T.radius.m) {
  const P = T.overlayPlate, far = 10000, k = g.getTransform().a; // shadowOffset is in device px
  g.save();
  for (const s of T.shadows[1]) {
    g.shadowColor = s.color; g.shadowBlur = s.blur * k; g.shadowOffsetX = far * k; g.shadowOffsetY = s.y * k;
    g.fillStyle = '#000'; g.beginPath(); g.roundRect(x - far, y, w, h, r); g.fill();
  }
  g.shadowColor = 'transparent'; g.shadowOffsetX = g.shadowOffsetY = 0;
  g.fillStyle = P.fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill();
  g.strokeStyle = P.edge; g.lineWidth = 1; g.beginPath(); g.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r); g.stroke();
  g.save(); g.beginPath(); g.roundRect(x, y, w, h, r); g.clip(); g.fillStyle = P.highlight; g.fillRect(x, y + 1, w, 1); g.restore();
  g.restore();
}

// One line of parts on a plate: {text, color, weight, size} | {dot: color} | {key: 'Enter'} (a keycap) | {sp: px}.
const KEY_H = 18;
function partWidth(p) {
  if (p.sp) return p.sp;
  if (p.dot) return 7 + 8;
  if (p.key) { g.font = UI(11, '600'); return g.measureText(p.key).width + 12; }
  g.font = UI(p.size || 14, p.weight || ''); return g.measureText(p.text).width;
}
const partsWidth = parts => parts.reduce((s, p) => s + partWidth(p), 0);
function drawParts(parts, x, cy) {
  g.save(); g.textBaseline = 'middle';
  for (const p of parts) {
    const w = partWidth(p);
    if (p.dot) { g.fillStyle = p.dot; g.beginPath(); g.arc(x + 3.5, cy, 3.5, 0, Math.PI * 2); g.fill(); }
    else if (p.key) {
      g.fillStyle = 'rgba(255,255,255,0.12)'; g.beginPath(); g.roundRect(x, cy - KEY_H / 2, w, KEY_H, T.radius.xs); g.fill();
      g.font = UI(11, '600'); g.fillStyle = '#E6E6E6'; g.fillText(p.key, x + 6, cy + 0.5);
    } else if (p.text) { g.font = UI(p.size || 14, p.weight || ''); g.fillStyle = p.color || T.text; g.fillText(p.text, x, cy + 1); }
    x += w;
  }
  g.restore();
}

// A one-line pill of parts placed beside (x, y) by the label registry (avoiding other labels, marks and the
// buddy). gap: room kept between the anchor and the pill. grid: the screenshot's busy grid (mark labels keep off busy cells).
function pill(x, y, parts, key, gap = 12, now = lastNow, grid = null) {
  g.save();
  const P = T.overlayPlate, w = partsWidth(parts) + P.padX * 2, h = 20 + P.padY * 2, sig = JSON.stringify(parts);
  let placed = key && labels.get(key);
  if (!placed || placed.text !== sig) {
    const others = [...labels].filter(([k]) => k !== key).map(([, l]) => l.rect);
    // Another plate or a step badge under a label hides it: those weigh 4x a mark's (rough) box.
    placed = { text: sig, rect: buddyLayout.placeLabel({ x, y }, { w, h }, [...others, ...others, ...others, ...others, ...buddyInk.obstacles(), buddyBox], bounds(), gap, grid) };
    if (key) labels.set(key, placed);
  }
  const r = placed.rect;
  popped(r, pop(key || `u:${sig}`, now), () => { plate(r.x, r.y, w, h); drawParts(parts, r.x + P.padX, r.y + h / 2); });
  g.restore();
  return r;
}
// tone: 'danger' for blocked or refused hints (a small danger dot, nothing else red).
function bubble(x, y, text, key, tone, gap = 12) {
  return pill(x, y, [...(tone === 'danger' ? [{ dot: T.danger }] : []), { text }], key, gap);
}

function drawFading(now) {
  for (let i = fading.length - 1; i >= 0; i--) {
    const f = fading[i], a = 1 - (now - f.t0) / OUT;
    if (a <= 0) { fading.splice(i, 1); continue; }
    g.save(); g.globalAlpha *= a; plate(f.rect.x, f.rect.y, f.rect.w, f.rect.h); drawParts(f.parts, f.rect.x + T.overlayPlate.padX, f.rect.y + f.rect.h / 2); g.restore();
  }
}

// Numbered step badge: an ink disc with a paper outline and number (p scales it in).
function badge(x, y, n, p = 1) {
  g.save(); g.translate(x, y); g.scale(p, p);
  g.shadowColor = T.shadow; g.shadowBlur = 6; g.shadowOffsetY = 2;
  g.fillStyle = T.ink; g.beginPath(); g.arc(0, 0, 10, 0, Math.PI * 2); g.fill();
  g.shadowColor = 'transparent'; g.strokeStyle = T.paper; g.lineWidth = 2; g.stroke();
  g.fillStyle = T.paper; g.font = MONO(12, '700'); g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), 0, 1);
  g.restore();
}

// Caption opacity: full while a turn runs, fading out 6 s after it goes idle (or after the last update), and
// over 160 ms on caption-clear.
function captionAlpha(now) {
  if (!caption || !settings.captions) return 0;
  if (caption.leaveAt) return calm() ? 0 : Math.max(0, 1 - (now - caption.leaveAt) / CAPTION_OUT);
  if (mode !== 'idle') return 1;
  const quiet = now - Math.max(idleAt, caption.updatedAt) - (caption.hold || CAPTION_HOLD);
  return quiet <= 0 ? 1 : Math.max(0, 1 - quiet / CAPTION_FADE);
}

// Lesson step tracker text: "Step 2 of 5" + the step title, one line.
function trackerParts() {
  const l = lesson, head = l.state === 'planning' ? 'Planning your lesson' : l.state === 'done' ? 'Lesson done' : `Step ${l.step} of ${l.total || 0}`;
  let title = l.state === 'done' || l.state === 'planning' ? l.goal : l.title;
  g.font = UI(12);
  if (title && g.measureText(title).width > 250) { while (title.length > 1 && g.measureText(`${title}…`).width > 250) title = title.slice(0, -1); title = `${title.trimEnd()}…`; }
  return [{ text: head, size: 12, weight: '600' }, ...(title ? [{ sp: 8 }, { text: title, size: 12, color: T.muted }] : [])];
}

// Captions, phrase by phrase: the phrase being spoken at full strength, the one before it at 55 %, at most 3
// lines (a held summary 6), 14/20 body, the plate at most 360 px wide. A new phrase slides up 4 px as it fades
// in. The lesson tracker rides on top of the same group. Placed beside the buddy away from the target, clear of
// the target ring, marks, labels and the plan card.
function captionGroup(x, y, alpha, capA, now, below) {
  const P = T.overlayPlate, maxW = 360 - P.padX * 2, lh = 20, maxLines = caption?.hold ? 6 : 3;
  g.save(); g.globalAlpha = alpha;
  g.font = UI(14);
  const m = t => g.measureText(t).width;
  let rows = [], last = null;
  if (caption && capA > 0) {
    const ph = caption.phrases; last = ph[ph.length - 1];
    const newest = wrapLines(m, last.text, maxW, maxLines, { balance: true });
    const prev = ph.length > 1 ? ph[ph.length - 2] : null, room = maxLines - newest.length;
    const older = prev && room > 0 ? wrapLines(m, prev.text, maxW, room, { balance: true }) : [];
    const oldRuns = prev ? spanRuns(older, prev.text, prev.tints) : [], newRuns = spanRuns(newest, last.text, last.tints);
    rows = [...older.map((t, i) => ({ t, old: true, runs: oldRuns[i] })), ...newest.map((t, i) => ({ t, runs: newRuns[i] }))];
  }
  const track = lesson ? trackerParts() : null;
  const tw = track ? partsWidth(track) + P.padX * 2 : 0, th = track ? 16 + P.padY * 2 : 0;
  g.font = UI(14);
  const cw = rows.length ? Math.max(...rows.map(r => m(r.t))) + P.padX * 2 : 0, ch = rows.length ? rows.length * lh + P.padY * 2 : 0;
  if (!rows.length && !track) { g.restore(); return null; }
  const W = Math.max(cw, tw), H = ch + th + (ch && th ? 6 : 0);
  const avoid = [...labelRects(), ...buddyInk.obstacles(), buddyBox, ...(plan && window.buddyPlanRect ? [window.buddyPlanRect] : [])];
  const away = target ? { x: target.x, y: target.y } : buddyGhost.target();
  const r = buddyLayout.placeCaption({ x, y: y + below, ...(faceX != null && { rx: faceX }) },{ w: W, h: H }, avoid, bounds(), away, capSide, buddyInk.grid());
  capSide = r.side;
  if (track) {
    window.buddyTrackerRect = { x: r.x, y: r.y, w: tw, h: th };
    plate(r.x, r.y, tw, th); drawParts(track, r.x + P.padX, r.y + th / 2);
  }
  if (rows.length) {
    const by = r.y + (th ? th + 6 : 0);
    window.buddyCaptionRect = { x: r.x, y: by, w: cw, h: ch };
    g.globalAlpha = alpha * capA;
    popped({ x: r.x, y: by, w: cw, h: ch }, pop('caption', now), () => {
      plate(r.x, by, cw, ch);
      const e = calm() ? 1 : easeOut((now - last.t0) / 200);
      g.font = UI(14); g.textBaseline = 'middle';
      const color = caption.role === 'user' ? T.muted : T.text;
      rows.forEach((row, i) => {
        g.save();
        g.globalAlpha *= row.old ? 1 - 0.45 * e : e;
        const ty = by + P.padY + lh * i + lh / 2 + 1 + (row.old ? 0 : 4 * (1 - e));
        if (row.runs.length < 2 && !row.runs[0]?.color) { g.fillStyle = color; g.fillText(row.t, r.x + P.padX, ty); }
        else { // tinted words: the same line, drawn run by run
          let tx = r.x + P.padX;
          for (const run of row.runs) { g.fillStyle = run.color || color; g.fillText(run.t, tx, ty); tx += m(run.t); }
        }
        g.restore();
      });
    });
  }
  g.restore();
  return r;
}

// Access level, always on the buddy: a ring OUTSIDE the paper outline with a 2 px gap, so the cursor-set
// silhouette is never recolored. One hue: look thin faint, ask muted, plan a double accent ring, auto a solid
// accent ring that dashes and turns only while an action runs. path(d) traces the outline pushed out by d px.
const RING_GAP = 1.25 + 2; // half the 2.5 px paper outline, then the gap
const RINGS = { look: [[1.5, 0]], ask: [[1.5, 0]], plan: [[1.5, 0], [1.5, 3.5]], auto: [[2, 0, true]] };
function levelRing(path, lvl, now) {
  if (!RINGS[lvl]) return;
  g.save(); g.lineJoin = 'round'; g.strokeStyle = T.levels[lvl]; g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 2;
  for (const [w, off, dash] of RINGS[lvl]) {
    path(RING_GAP + off + w / 2);
    if (dash && flags.acting) { g.setLineDash([4, 3]); g.lineDashOffset = calm() ? 0 : -now / 45; }
    g.lineWidth = w; g.stroke(); g.setLineDash([]);
  }
  g.restore();
}
// The AUTO tag shows while acting and for 5 s after a level change (with the accent ring it keeps Autopilot
// visible, §8.2); never while a step waits, so a risky step shows only its red.
const showAuto = now => settings.access === 'auto' && !flags.awaiting && (flags.acting || now - levelChangedAt < AUTO_TAG_MS);
function autoChip(x, cy) {
  g.save(); g.font = UI(10, '600');
  const w = g.measureText('AUTO').width + 10;
  g.fillStyle = rgba(T.accent, 0.18); g.beginPath(); g.roundRect(x, cy - 8, w, 16, 8); g.fill();
  g.fillStyle = T.accent; g.textBaseline = 'middle'; g.fillText('AUTO', x + 5, cy + 0.5);
  g.restore();
  return w;
}
const autoChipW = () => { g.save(); g.font = UI(10, '600'); const w = g.measureText('AUTO').width + 10; g.restore(); return w; };
// The mode letter in a small ink badge at the pointer's tail, for 5 s after the mode changes (never for Buddy).
function modeBadge(p, now) {
  if (!settings.badge || settings.mode === 'buddy' || now - modeChangedAt > AUTO_TAG_MS) return;
  g.save();
  g.beginPath(); g.arc(p.x, p.y, 7.5, 0, Math.PI * 2);
  g.fillStyle = T.ink; g.fill(); g.strokeStyle = T.paper; g.lineWidth = 1.5; g.stroke();
  g.fillStyle = T.paper; g.font = MONO(9, '700'); g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(settings.badge, p.x, p.y + 0.5);
  g.restore();
}

// The plan waiting for its one approval: headline title, numbered steps with hanging indents, and keycaps only
// while it waits. A text card (a draft to paste, a clipboard result) has plan.lines instead: wrapped, at most
// CARD_ROWS rows; plan.mono (clipboard results, often tables) keeps each line as it is in Cascadia Mono.
const CARD_ROWS = 14, STEP_ROWS = 3;
// One keycap grammar everywhere: '[Enter] Paste  [Esc] Cancel', the keycap holds only the key name and the verb
// follows in muted caption type. 'Enter Paste · Esc Cancel' -> keycap parts while it waits; without waiting only
// the words ('Pasting').
function footParts(foot, waits) {
  const out = [];
  for (const part of String(foot || '').split(' · ')) {
    const key = /^(Enter|Esc)(?: [✓✕])?(?:\s+(.*))?$/.exec(part);
    if (key && !waits) continue;
    if (out.length) out.push({ sp: 12 });
    if (key) { out.push({ key: key[1] }); if (key[2]) out.push({ sp: 6 }, { text: key[2], size: 12, color: T.muted }); }
    else out.push({ text: part, size: 12, color: T.muted });
  }
  return out;
}
function planCard(x, y, now, alpha) {
  const lh = 20, pad = 12, maxW = 340;
  const leave = plan.leaveAt ? 1 - (now - plan.leaveAt) / OUT : 1;
  if (leave <= 0 || calm() && plan.leaveAt) { plan = null; window.buddyPlanRect = null; return; }
  g.save(); g.globalAlpha = alpha * leave;
  const fit = (text, font, max = maxW) => { g.font = font; let t = text; if (g.measureText(t).width <= max) return t; while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1); return `${t.trimEnd()}…`; };
  const head = fit(plan.title || 'This task', UI(15, '600'));
  const bodyFont = plan.mono ? MONO(12) : UI(14);
  let rows = [], nums = [], ind = 0;
  if (plan.lines) {
    g.font = bodyFont;
    rows = plan.mono ? plan.lines.map(l => fit(l, bodyFont)) : plan.lines.flatMap(l => (l.trim() ? wrapLines(t => g.measureText(t).width, l, maxW, 99) : ['']));
    if (rows.length > CARD_ROWS) rows = [...rows.slice(0, CARD_ROWS - 1), `… ${rows.length - CARD_ROWS + 1} more lines`];
  } else {
    // Steps wrap with a hanging indent (up to STEP_ROWS rows each): the plan is approved from this card.
    g.font = UI(14); ind = g.measureText(`${plan.steps.length}.  `).width;
    plan.steps.forEach((s, i) => {
      let ls = wrapLines(t => g.measureText(t).width, s, maxW - ind, 99);
      if (ls.length > STEP_ROWS) ls = [...ls.slice(0, STEP_ROWS - 1), fit(ls.slice(STEP_ROWS - 1).join(' '), UI(14), maxW - ind)];
      ls.forEach((l, j) => { rows.push(l); nums.push(j ? '' : `${i + 1}.`); });
    });
  }
  const waits = !plan.lines || plan.tone === 'ask';
  const foot = plan.lines ? footParts(plan.foot, waits) : footParts('Enter Run all · Esc Cancel', true);
  g.font = UI(15, '600'); let w = g.measureText(head).width;
  g.font = bodyFont; rows.forEach(r => { w = Math.max(w, ind + g.measureText(r).width); });
  w = Math.max(w, partsWidth(foot)) + pad * 2;
  const footH = foot.length ? 8 + KEY_H : 0, h = pad + 20 + 6 + lh * rows.length + footH + pad;
  // Beside the buddy, off the target ring, the marks and the screen's text where there is quiet space near; placed
  // again only when the buddy moves a step, the card's size changes or a new screenshot's grid arrives.
  const grid = buddyInk.grid(), key = `${Math.round(x / 24)},${Math.round(y / 24)},${Math.round(w)},${Math.round(h)},${target ? `${target.x},${target.y}` : ''}`;
  if (!plan.at || plan.at.key !== key || plan.at.grid !== grid) {
    const ring = target ? [{ x: target.x - 22, y: target.y - 22, w: 44, h: 44 }] : [];
    plan.at = { key, grid, r: buddyLayout.placeCard({ x, y }, { w, h }, [buddyBox, ...ring, ...buddyInk.obstacles()], bounds(), grid) };
  }
  const bx = plan.at.r.x, by = plan.at.r.y;
  window.buddyPlanRect = { x: bx, y: by, w, h };
  popped(window.buddyPlanRect, pop('plan', now), () => {
    plate(bx, by, w, h);
    g.textBaseline = 'middle'; g.fillStyle = T.paper;
    g.font = UI(15, '600'); g.fillText(head, bx + pad, by + pad + 10 + 1);
    const top = by + pad + 20 + 6;
    rows.forEach((r, i) => {
      const cy = top + lh * i + lh / 2 + 1;
      if (nums[i]) { g.font = UI(14, '600'); g.fillStyle = T.muted; g.fillText(nums[i], bx + pad, cy); }
      g.font = bodyFont; g.fillStyle = T.text; g.fillText(r, bx + pad + ind, cy);
    });
    if (foot.length) drawParts(foot, bx + pad, top + lh * rows.length + 8 + KEY_H / 2);
  });
  g.restore();
}

// The agent strip ('⚙ 2 running · 1 done') above the buddy: the same plate in caption type, the gear in the accent.
function boardPill(text, alpha) {
  const parts = [{ text: text.slice(0, 1), size: 12, color: T.accent }, { sp: 6 }, { text: text.slice(1).trim(), size: 12 }];
  const P = T.overlayPlate, w = partsWidth(parts) + P.padX * 2, h = 16 + P.padY * 2;
  const bx = Math.max(8, Math.min(buddyBox.x + 14, innerWidth - 8 - w)), by = Math.max(8, buddyBox.y - h - 4);
  window.buddyBoardRect = { x: bx, y: by, w, h };
  g.save(); g.globalAlpha = alpha; plate(bx, by, w, h); drawParts(parts, bx + P.padX, by + h / 2); g.restore();
}

// ---------- the character ----------
// Motifs from the cursor set, drawn at the pointer's top right (or the plate's corner).
// busyArc: 'busy', a dark track with a sweeping accent arc; period in ms per turn.
// track: the full circle under the arc (the big thinking ring uses a faint accent, calm on light pages too).
function busyArc(cx, cy, r, now, w = 3, period = 1130, track = 'rgba(20,20,20,0.32)') {
  const a = calm() ? -Math.PI / 2 : (now / period) * Math.PI * 2;
  g.save(); g.lineCap = 'round';
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.strokeStyle = track; g.lineWidth = w + 1; g.stroke();
  g.beginPath(); g.arc(cx, cy, r, a, a + Math.PI * 1.1); g.strokeStyle = T.accent; g.lineWidth = w; g.stroke();
  g.restore();
}
function disc(cx, cy, r, fill, stroke = T.paper) {
  g.shadowColor = T.shadow; g.shadowBlur = 4; g.shadowOffsetY = 1;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill();
  g.shadowColor = 'transparent'; g.shadowOffsetY = 0; g.strokeStyle = stroke; g.lineWidth = 2; g.stroke();
}
function motif(state, p, now) {
  g.save();
  if (state === 'acting') { disc(p.x, p.y, 7, T.ink); busyArc(p.x, p.y, 4, now, 2.2); } // 'working': ring at the top right
  else if (state === 'awaiting') { // 'help': a question mark
    disc(p.x, p.y, 8, T.ink); g.fillStyle = T.paper; g.font = MONO(12, '700'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', p.x, p.y + 1);
  } else if (state === 'blocked') { // 'unavailable': red disc with a dark slash
    disc(p.x, p.y, 8, T.danger, T.ink);
    g.strokeStyle = T.ink; g.lineWidth = 2.6; g.lineCap = 'round';
    g.beginPath(); g.moveTo(p.x - 4.2, p.y - 4.2); g.lineTo(p.x + 4.2, p.y + 4.2); g.stroke();
  } else if (state === 'agents') { // a small ring with the running count
    disc(p.x, p.y, 8, T.ink); busyArc(p.x, p.y, 8, now, 1.6);
    g.fillStyle = T.paper; g.font = MONO(10, '700'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(flags.agents), p.x, p.y + 1);
  }
  g.restore();
}

// The listening waveform: 5 bars following the mic level (40 ms attack, 160 ms release), drawn from x.
function waveform(x, cy, now, dt) {
  const fresh = now - levelAt < 200;
  g.save(); g.fillStyle = T.accent;
  bars.forEach((v, i) => {
    bars[i] = M.follow(v, (fresh ? level : 0) * BAR_W[i], dt);
    const bh = 3 + bars[i] * 12;
    g.beginPath(); g.roundRect(x + i * 5.5, cy - bh / 2, 3, bh, 1.5); g.fill();
  });
  g.restore();
}
const WAVE_W = 5 * 5.5 + 2;
// Thinking: a soft light band sweeping across the plate (1.2 s; 2 s thinking deeper). Off in calm().
function shimmer(path, x, w, now, period) {
  if (calm()) return;
  const p = (now % period) / period, cx = x - 40 + (w + 80) * p;
  g.save(); path(); g.clip();
  const gr = g.createLinearGradient(cx - 30, 0, cx + 30, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.16)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(cx - 30, -1e4, 60, 2e4);
  g.restore();
}

// The face pill: Cascadia Mono 12 px, paper on the plate (no outline); listening carries the waveform, the
// AUTO tag rides at its end. flip {right, y}: where it goes instead when it would run off the right edge.
// Thinking deeper: 'thinking deeper' trails the face in muted caption type for its first 1.5 s.
function facePill(x, y, face, state, now, dt, flip) {
  g.save(); g.font = MONO(12);
  const listening = state === 'listening', auto = showAuto(now), tw = g.measureText(face).width, h = 22;
  const deepA = state === 'deep' && now - deepSince < 1500 ? 1 - Math.max(0, (now - deepSince - 1200) / 300) : 0;
  const deepParts = [{ text: 'thinking deeper', size: 12, color: T.muted }], deepW = deepA ? partsWidth(deepParts) + 8 : 0;
  g.font = MONO(12);
  const w = tw + 16 + (listening ? WAVE_W + 6 : 0) + (auto ? autoChipW() + 6 : 0) + deepW;
  if (flip && (flip.force || x + w > innerWidth - 8)) { x = flip.right - w; y = flip.y; }
  const top = y - h / 2, path = () => { g.beginPath(); g.roundRect(x, top, w, h, h / 2); };
  plate(x, top, w, h, h / 2);
  g.font = MONO(12); g.fillStyle = state === 'blocked' ? T.danger : T.paper; g.textBaseline = 'middle'; g.fillText(face, x + 8, y + 1);
  let cx = x + 8 + tw + 6;
  if (listening) { waveform(cx, y, now, dt); cx += WAVE_W + 6; }
  if (auto) { autoChip(cx, y); cx += autoChipW() + 6; }
  if (deepA) { g.save(); g.globalAlpha *= deepA; drawParts(deepParts, cx + 2, y); g.restore(); }
  if (state === 'thinking' || state === 'deep') shimmer(path, x, w, now, state === 'deep' ? 2000 : 1200);
  g.restore();
  return { x, y: top, w, h };
}

// Under the face: the step dots of an Autopilot or approved-plan loop (done filled, the current one a pulsing
// ring, '+n' past 10). Returns the rows' bottom.
function underFace(x, y, state, now) {
  let bottom = y;
  if (steps) {
    const n = Math.min(10, Math.max(steps.total, steps.done + 1)), more = Math.max(steps.total, steps.done + 1) - n;
    g.save(); g.font = UI(11, '600');
    const extra = more > 0 ? g.measureText(`+${more}`).width + 6 : 0, w = 12 + n * 10 - 4 + extra, h = 16, top = bottom + 4;
    plate(x, top, w, h, h / 2);
    for (let i = 0; i < n; i++) {
      const cx = x + 9 + i * 10, cy = top + h / 2;
      g.beginPath();
      if (i < steps.done) { g.arc(cx, cy, 3, 0, Math.PI * 2); g.fillStyle = T.paper; g.fill(); }
      else if (i === steps.done) {
        const r = 3.2 + (calm() ? 0 : 0.6 * Math.sin(now / 160)); g.arc(cx, cy, r, 0, Math.PI * 2); g.strokeStyle = T.accent; g.lineWidth = 1.6; g.stroke();
      } else { g.arc(cx, cy, 2.5, 0, Math.PI * 2); g.fillStyle = 'rgba(249,249,249,0.28)'; g.fill(); }
    }
    if (more > 0) { g.fillStyle = T.muted; g.textBaseline = 'middle'; g.fillText(`+${more}`, x + 9 + n * 10 - 2, top + h / 2 + 0.5); }
    window.buddyStepsRect = { x, y: top, w, h };
    g.restore();
    bottom = top + h;
  } else window.buddyStepsRect = null;
  return bottom;
}

function drawCharacter(state, now, dt, alpha) {
  const ascii = settings.buddyStyle === 'ascii', still = arrived();
  if (state === 'deep' && lastState !== 'deep') deepSince = now;
  lastState = state;
  const fresh = now - levelAt < 150;
  const open = state === 'speaking' && !calm() && (fresh ? level > 0.2 : Math.sin(now / 130) > 0);
  const face = buddyFaces.faceFor(state, { open, missing: missingGlyphs });
  const { x, y } = body;
  g.save(); g.globalAlpha = alpha;
  if (ascii) {
    // One line on a rounded ink halo plate: a small paper pointer (the hotspot, its tip at (x, y)) then the
    // face. Vector, not a '◤' glyph: that falls back to a font where it reads like an 'r'.
    g.font = MONO(15 * body.scale);
    const ps = 0.55 * body.scale, pw = 17 * ps, ph = 24 * ps, gap = 4 * body.scale;
    const mf = g.measureText(face), pad = 6, base = y + mf.actualBoundingBoxAscent + 1;
    const listening = state === 'listening', auto = still && showAuto(now);
    const tail = (listening ? WAVE_W + 6 : 0) + (auto ? autoChipW() + 6 : 0);
    const bottom = Math.max(y + ph, base + mf.actualBoundingBoxDescent);
    const r = { x: x - pad, y: y - pad, w: pw + gap + mf.width + tail + pad * 2, h: bottom - y + pad * 2 };
    const platePath = (d = 0) => { g.beginPath(); g.roundRect(r.x - d, r.y - d, r.w + 2 * d, r.h + 2 * d, T.radius.m + d); };
    if (still) levelRing(platePath, settings.access, now);
    g.shadowColor = T.shadow; g.shadowBlur = 8; g.shadowOffsetY = 2;
    g.fillStyle = T.plate; platePath(); g.fill();
    g.shadowColor = 'transparent'; g.strokeStyle = T.paper; g.lineWidth = 2.5; g.stroke();
    g.fillStyle = state === 'blocked' ? T.danger : T.paper; g.textBaseline = 'alphabetic';
    g.save(); g.translate(x, y); g.lineJoin = 'round'; pointerPath(ps); g.fill(); g.restore();
    g.fillText(face, x + pw + gap, base);
    let cx = x + pw + gap + mf.width + 6;
    const mid = r.y + r.h / 2;
    if (listening) { waveform(cx, mid, now, dt); cx += WAVE_W + 6; }
    if (auto) autoChip(cx, mid);
    if (state === 'thinking' || state === 'deep') shimmer(platePath, r.x, r.w, now, state === 'deep' ? 2000 : 1200);
    let low = r.y + r.h;
    if (still) {
      modeBadge({ x: r.x - 2, y: r.y + r.h + 2 }, now);
      if (state === 'thinking' || state === 'deep') { disc(r.x + r.w, r.y, 7, T.ink); busyArc(r.x + r.w, r.y, 4, now, 2.2, state === 'deep' ? 2000 : 1130); }
      else motif(state, { x: r.x + r.w, y: r.y }, now);
      low = underFace(r.x, r.y + r.h + 2, state, now);
    }
    faceX = r.x;
    buddyBox ={ x: r.x - 12, y: r.y - 12, w: r.w + 24, h: low - r.y + 24 };
  } else {
    const sc = body.scale * (state === 'idle' && still && !calm() ? M.breath(now) : 1);
    // Near the right or bottom edge the pointer mirrors about its tip, so its body (and badges) point inward.
    flipX = x + 30 > innerWidth - 2 ? -1 : 1; flipY = y + 34 > innerHeight - 2 ? -1 : 1;
    const c = onPointer(PTR_C[0] * sc / body.scale, PTR_C[1] * sc / body.scale);
    if (still) { g.save(); g.translate(x, y); g.rotate(body.angle); g.scale(flipX, flipY); levelRing(d => pointerPath(sc, d), settings.access, now); g.restore(); }
    drawPointer(x, y, { scale: sc, angle: body.angle, fx: flipX, fy: flipY });
    // 'busy' (thinking): a thin ring concentric with the pointer's center, clear of the outline and the level
    // ring, on a faint accent track; thinking deeper turns slower on a slightly wider ring.
    const ringR = still && state === 'thinking' ? 23 : still && state === 'deep' ? 26 : 0;
    if (ringR) busyArc(c.x, c.y, ringR, now, 1.5, state === 'deep' ? 2000 : 1130, rgba(T.accent, 0.2));
    const wantDX = ringR ? PTR_C[0] + ringR + 8 : 31;
    pillDX = calm() ? wantDX : pillDX + (wantDX - pillDX) * Math.min(1, dt / 90);
    let box = { x: Math.min(x, x + 29 * flipX) - 12, y: Math.min(y, y + 38 * flipY) - 12, w: 41, h: 50 };
    if (ringR) box = { x: c.x - ringR - 3, y: c.y - ringR - 3, w: ringR * 2 + 6, h: ringR * 2 + 6 };
    if (still) {
      modeBadge(onPointer(-4, 29), now);
      motif(state, onPointer(23, -3), now); // clear of the 2.5 px paper outline
      // Beside the pointer; mirrored to its left when the pointer is (or the pill would run off the right edge).
      const py = y + 13 * flipY;
      const pill = facePill(x + pillDX, py, face, state, now, dt, { right: x - pillDX, y: py, force: flipX < 0 });
      faceX = pill.x > x ? pill.x : null;
      const low = underFace(pill.x, pill.y + pill.h, state, now);
      const left = Math.min(box.x, pill.x), right = Math.max(box.x + box.w, pill.x + pill.w), top = Math.min(box.y, pill.y);
      box = { x: left, y: top, w: right - left, h: Math.max(box.y + box.h, low) - top };
    }
    buddyBox = box;
  }
  g.restore();
}

function draw(now) {
  drawScene(now);
  g.globalAlpha = 1;
  buddyGhost.label(now); // after the buddy: its pill keeps off this frame's buddy and face pill
  drawFading(now);
}
function drawScene(now) {
  const dt = Math.min(500, now - (lastNow || now)); lastNow = now;
  update(now, dt);
  if (target?.arriveId && (arrived() || calm())) { buddy.send('flight-arrived', { id: target.arriveId }); target.arriveId = null; } // main fires the action
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.globalAlpha = 1;
  g.clearRect(0, 0, innerWidth, innerHeight);
  buddyInk.draw(now);
  drawRipples(now);
  buddyTracer.draw(g, now);
  buddyGhost.draw(now);
  const capA = captionAlpha(now);
  if (caption && capA <= 0 && (mode === 'idle' || caption.leaveAt)) { caption = null; unpop('caption'); }
  // Transient buddy: fade in fast (~150 ms) when a turn starts, out (~300 ms) 1 s after it is fully quiet.
  const strip = boardText(flags.board, settings.boardVisible); // shown while agents run (and in Dev mode while tasks exist)
  const busy = mode !== 'idle' || target || flight || capA > 0 || hint || lesson || plan || strip || steps;
  if (busy) quietSince = now;
  const wanted = buddyWanted({ alwaysShow: settings.alwaysShow, mode, target, flight, caption: capA > 0, hint, lesson: !!lesson || !!plan || !!strip, quietSince, now });
  bodyAlpha = wanted ? Math.min(1, bodyAlpha + dt / 150) : Math.max(0, bodyAlpha - dt / 300);
  if (!body.visible || bodyAlpha <= 0) return;
  const { x, y } = body;
  const alpha = bodyAlpha * body.fade;
  g.globalAlpha = alpha;
  if (plan) planCard(x, y, now, alpha);
  const state = buddyFaces.buddyState({ mode, ...flags, pointing: !!target && !target.action });
  drawCharacter(state, now, dt, alpha);
  g.globalAlpha = alpha;
  // the caption group goes under the buddy's rows (deep label, step dots), clear of everything placed so far
  if (capA > 0 || lesson) captionGroup(x, y, alpha, capA, now, Math.max(0, buddyBox.y + buddyBox.h - y - 36));
  if (strip && !plan && !target && arrived()) boardPill(strip, alpha);
  if (target && !target.action && arrived()) {
    if (target.step) { reserve('point-badge', { x: x - 29, y: y - 29, w: 22, h: 22 }); badge(x - 18, y - 18, target.step); }
    const text = target.step && target.label ? `${target.step} · ${target.label}` : target.label;
    if (text) bubble(x, y, text, 'point');
  }
  if (hint && !target) pill(x, y, [...(flags.blocked ? [{ dot: T.danger }] : []), { text: hint }], undefined, 12, now);
}

buddyInk.init(g, { pill, reserve, forget, labelRects, calm, box: () => buddyBox, plate, drawParts, partsWidth, pop, shown: tintCaption, demo: startDemo });
buddyGhost.init(g, {
  pill, forget, reserve, box: () => buddyBox, arrived, calm, captioned: () => !!caption && !caption.leaveAt && caption.role === 'buddy', anchor: () => (body.visible ? { x: body.x, y: body.y } : cursor),
  fly: p => pointAt({ ...p, action: true }), demoing, release: () => { if (target?.action) releaseAt = performance.now() + RELEASE_MS; },
});
// Frame pacing. The overlay is a full-screen transparent window, and every redraw makes the compositor blend all of
// it again, so 60 fps of nothing costs real GPU and CPU on an idle desktop. Anything from main (a cursor move, a new
// state, a caption, a mark…) or anything still animating draws at full rate; one second after the last of those the
// buddy only breathes, which IDLE_MS (15 fps) keeps smooth, and a hidden buddy with nothing on screen stops drawing.
const IDLE_MS = 1000 / 15, WAKE_MS = 1000;
let lastSeen = [], wokeAt = 0, drawnAt = -Infinity, blank = false;
function frameWanted(now) {
  const seen = [cursor, mode, hint, target, flight, caption, lesson, plan, steps, levelAt, flags, settings, dpr];
  if (seen.some((v, i) => v !== lastSeen[i])) { lastSeen = seen; wokeAt = now; }
  const lively = now - wokeAt < WAKE_MS || mode !== 'idle' || target || flight || caption || hint || lesson || plan || steps || demoing()
    || ripples.length || fading.length || buddyInk.active() || buddyTracer.active() || buddyGhost.active()
    || flags.acting || flags.awaiting || flags.teaching || flags.agents; // running agents spin a motif; the task strip alone is still text
  if (lively) { blank = false; return true; }
  const hidden = !body.visible || (bodyAlpha <= 0 && !settings.alwaysShow); // no cursor on this screen, or faded out
  if (hidden) { const first = !blank; blank = true; return first; } // one clear frame, then nothing
  return now - drawnAt >= IDLE_MS - 1;
}
(function loop(now) { if (frameWanted(now)) { draw(now); drawnAt = now; } requestAnimationFrame(loop); })(performance.now());
