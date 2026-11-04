// Draws the buddy: a rounded dark pointer with a white outline (the cursor-set look, SPEC §8.3) that rides
// next to the cursor with a little monospace face showing its state, and flies off to point at things.
// ASCII style draws a one-line figure (a small paper pointer then the face) on an ink plate instead of the pointer.
const canvas = document.getElementById('c');
const g = canvas.getContext('2d');
const T = buddyTheme;
const OFFSET = { x: 22, y: 18 };
const REST = 0; // pointer angle at rest: tip up-left, like the system cursor

let dpr = 1, cursor = null, mode = 'idle', level = 0, levels = new Array(5).fill(0), hint = '';
let flags = {}; // {blocked, acting, awaiting, teaching, agents, board} from main's 'state'
// Buddy body position/rotation; animates between "follow cursor" and "at target".
const body = { x: -100, y: -100, angle: REST, scale: 1, visible: false, fade: 1 };
let flight = null;   // {from, to, ctrl, t0, dur, back, fade}
let target = null;   // {x, y, label}
let settings = { captions: true, alwaysShow: true, access: 'ask', mode: 'buddy', badge: 'B', motion: 'full', buddyStyle: 'cursor', boardVisible: false };
let plan = null;     // {title, steps, t0} while a plan waits for its one approval (Ask once per task); or a text card {title, lines, foot, tone, t0}
let caption = null;  // {role, text, updatedAt, hold}: hold (ms) keeps a summary up longer once Buddy is quiet
let lesson = null;   // {state, goal, step, total, title, done[]} while a lesson runs
let idleAt = 0, quietSince = -Infinity, bodyAlpha = 1, lastNow = 0;
const CAPTION_HOLD = 6000, CAPTION_FADE = 400;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const calm = () => settings.motion === 'minimal' || reducedMotion.matches; // Focus mode or the OS setting: no loops, fades for flights
const UI = (px, w = '') => `${w} ${px}px ${T.font}`.trim(), MONO = (px, w = '') => `${w} ${px}px ${T.mono}`.trim();

function resize() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
}
addEventListener('resize', resize); resize();

buddy.on('cursor', c => { cursor = c; });
buddy.on('state', s => {
  if (s.mode === 'idle' && mode !== 'idle') idleAt = performance.now();
  mode = s.mode; hint = s.hint || '';
  flags = { blocked: !!s.blocked, acting: !!s.acting, awaiting: !!s.awaiting, teaching: !!s.teaching, agents: s.agents || 0, board: s.board || null };
});
buddy.on('settings', s => { settings = { ...settings, ...s }; if (!settings.alwaysShow && bodyAlpha === 1 && mode === 'idle') bodyAlpha = 0; });
buddy.on('caption', c => {
  if (!c || !c.text) return;
  const text = c.append && caption?.role === c.role ? `${caption.text} ${c.text}` : c.text;
  caption = { role: c.role, text, updatedAt: performance.now(), hold: c.hold || (c.append && caption?.role === c.role ? caption.hold : 0) };
});
buddy.on('caption-clear', () => { caption = null; });
buddy.on('lesson', l => { lesson = l; });
buddy.on('plan-pending', p => { plan = { ...p, t0: performance.now() }; });
buddy.on('action-clear', () => { plan = null; });
buddy.on('level', v => { level = v; });
buddy.on('point', p => {
  const from = { x: body.visible ? body.x : (cursor ? cursor.x + OFFSET.x : p.x), y: body.visible ? body.y : (cursor ? cursor.y + OFFSET.y : p.y) };
  forgetPoint();
  target = { ...p, step: p.step ?? buddyInk.stepFor(p.id) }; startFlight(from, { x: p.x, y: p.y }, false);
});
buddy.on('mark-step', s => { if (target && target.id === s.id) target.step = s.step; });
buddy.on('point-clear', () => {
  if (!target) return;
  target = null; forgetPoint();
  if (cursor) startFlight({ x: body.x, y: body.y }, { x: cursor.x + OFFSET.x, y: cursor.y + OFFSET.y }, true);
  else { flight = null; }
});

function startFlight(from, to, back) {
  const dx = to.x - from.x, dy = to.y - from.y, dist = Math.hypot(dx, dy);
  // Arc control point: perpendicular lift proportional to distance.
  const lift = Math.min(220, dist * 0.35);
  const ctrl = { x: (from.x + to.x) / 2 - (dy / (dist || 1)) * lift, y: (from.y + to.y) / 2 + (dx / (dist || 1)) * lift * -1 };
  if (ctrl.y > Math.max(from.y, to.y)) ctrl.y = Math.min(from.y, to.y) - lift; // prefer arcing upward
  const fade = calm(); // reduced motion or Focus mode: a 150 ms fade out and in instead of a flight
  const dur = fade ? 150 : Math.max(380, Math.min(950, dist * 0.9));
  flight = { from, to, ctrl, t0: performance.now(), dur, back, fade };
}

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const bez = (a, c, b, t) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;
const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

function update(now) {
  body.fade = 1;
  if (flight) {
    const raw = Math.min(1, (now - flight.t0) / flight.dur), t = ease(raw);
    const { from, ctrl, to } = flight;
    if (flight.fade) {
      const p = raw < 0.5 ? from : to;
      body.x = p.x; body.y = p.y; body.fade = Math.abs(1 - 2 * raw); body.angle = REST; body.scale = 1;
    } else {
      const x = bez(from.x, ctrl.x, to.x, t), y = bez(from.y, ctrl.y, to.y, t);
      const t2 = Math.min(1, t + 0.02);
      const nx = bez(from.x, ctrl.x, to.x, t2), ny = bez(from.y, ctrl.y, to.y, t2);
      if (raw < 0.98) body.angle = wrapAngle(Math.atan2(ny - y, nx - x) - TIP_DIR); // tip first
      body.x = x; body.y = y; body.scale = 1 + Math.sin(raw * Math.PI) * 0.45;
    }
    body.visible = true;
    if (raw >= 1) { flight.back ? (flight = null) : (flight.done = true); }
    if (flight?.done) { body.angle = REST; body.scale = 1; }
    return;
  }
  if (target) { body.x = target.x; body.y = target.y; body.visible = true; return; }
  if (cursor) {
    const tx = cursor.x + OFFSET.x, ty = cursor.y + OFFSET.y;
    if (!body.visible) { body.x = tx; body.y = ty; }
    // Springy follow so it feels alive but never lags far behind.
    body.x += (tx - body.x) * 0.45; body.y += (ty - body.y) * 0.45;
    body.angle += (REST - body.angle) * 0.2; body.scale += (1 - body.scale) * 0.2;
    body.visible = true;
  } else body.visible = false;
}

// The pointer: a short, fat, rounded triangle 24 px tall with its tip (the hotspot) at the origin.
const PTR = [[0, 0], [0, 24], [17, 16]], PTR_R = [1.6, 3.2, 3.2], PTR_C = [17 / 3, 40 / 3];
const TIP_DIR = Math.atan2(-PTR_C[1], -PTR_C[0]); // centroid -> tip at rest
function pointerPath(s = 1) {
  const p = PTR.map(([a, b]) => [a * s, b * s]);
  g.beginPath(); g.moveTo((p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2);
  for (let i = 1; i <= 3; i++) g.arcTo(p[i % 3][0], p[i % 3][1], p[(i + 1) % 3][0], p[(i + 1) % 3][1], PTR_R[i % 3] * s);
  g.closePath();
}
// Ink fill, 2.5 px paper outline, soft drop shadow. The ghost of a proposed action keeps the full outline
// with a lighter fill (fillAlpha), so it stays the cursor-set shape on any background.
function drawPointer(x, y, { scale = 1, angle = REST, alpha = 1, fillAlpha = 1 } = {}) {
  g.save(); g.translate(x, y); g.rotate(angle); g.globalAlpha *= alpha; g.lineJoin = 'round';
  pointerPath(scale);
  const a = g.globalAlpha;
  g.shadowColor = T.shadow; g.shadowBlur = 6; g.shadowOffsetY = 2; g.fillStyle = T.ink; g.globalAlpha = a * fillAlpha; g.fill();
  g.globalAlpha = a; g.shadowColor = 'transparent'; g.strokeStyle = T.paper; g.lineWidth = 2.5; g.stroke();
  g.restore();
}
// World position of a point given in pointer coordinates.
function onPointer(px, py, angle = body.angle, s = body.scale) {
  const c = Math.cos(angle), sn = Math.sin(angle);
  return { x: body.x + (px * c - py * sn) * s, y: body.y + (px * sn + py * c) * s };
}

// Label registry: every keyed label is placed once (avoiding other labels, badges, marks and the
// buddy) and keeps its spot until its mark or point goes away. Unkeyed bubbles (hints) are not stored.
const labels = new Map(); // key -> {text, rect}
const forget = pred => { for (const k of [...labels.keys()]) if (pred(k)) labels.delete(k); };
const forgetPoint = () => forget(k => k === 'point' || k === 'point-badge');
const reserve = (key, rect) => { if (!labels.has(key)) labels.set(key, { text: '', rect }); };
const labelRects = () => [...labels.values()].map(l => l.rect);
window.buddyLabels = labelRects; // the preview counts overlaps from this
let buddyBox = { x: -100, y: -100, w: 0, h: 0 }; // the buddy's footprint last frame: labels keep off it

// Ink plate: rgba ink with a soft shadow, 10 px radius; an optional 3 px left rule in an accent color.
function plate(x, y, w, h, rule, r = T.radius.m) {
  g.shadowColor = T.shadow; g.shadowBlur = 10; g.shadowOffsetY = 2;
  g.fillStyle = T.plate; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill();
  g.shadowColor = 'transparent'; g.shadowOffsetY = 0;
  g.strokeStyle = 'rgba(249,249,249,0.14)'; g.lineWidth = 1; g.stroke(); // keeps the edge on dark pages
  if (rule) { g.fillStyle = rule; g.beginPath(); g.roundRect(x + 6, y + 6, 3, h - 12, 1.5); g.fill(); }
}

// tone: 'danger' for blocked or refused hints and risky actions; otherwise the accent rule. gap: room kept
// between the anchor and the label.
function bubble(x, y, text, key, tone, gap = 12) {
  g.save();
  g.font = UI(13, '600');
  const w = g.measureText(text).width + 28, h = 28;
  let placed = key && labels.get(key);
  if (!placed || placed.text !== text) {
    const others = [...labels].filter(([k]) => k !== key).map(([, l]) => l.rect);
    const avoid = [...others, ...buddyInk.obstacles(), buddyBox];
    placed = { text, rect: buddyLayout.placeLabel({ x, y }, { w, h }, avoid, { x: 8, y: 8, w: innerWidth - 16, h: innerHeight - 16 }, gap) };
    if (key) labels.set(key, placed);
  }
  const bx = placed.rect.x, by = placed.rect.y;
  plate(bx, by, w, h, tone === 'danger' ? T.danger : T.accent);
  g.fillStyle = T.paper; g.textBaseline = 'middle'; g.fillText(text, bx + 17, by + h / 2 + 1);
  g.restore();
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

// Caption opacity: full while a turn runs, fading out 6 s after it goes idle (or after the last update).
function captionAlpha(now) {
  if (!caption || !settings.captions) return 0;
  if (mode !== 'idle') return 1;
  const quiet = now - Math.max(idleAt, caption.updatedAt) - (caption.hold || CAPTION_HOLD);
  return quiet <= 0 ? 1 : Math.max(0, 1 - quiet / CAPTION_FADE);
}

// gap: room kept between the buddy and a bubble below it (for the lesson tracker).
function captionBubble(x, y, alpha, gap = 0) {
  g.save(); g.globalAlpha = alpha;
  g.font = UI(13);
  const lines = wrapLines(t => g.measureText(t).width, (caption.role === 'user' ? 'you: ' : '') + caption.text, 310, caption.hold ? 8 : 6);
  if (!lines.length) { g.restore(); return; }
  const lh = 18, w = Math.max(...lines.map(l => g.measureText(l).width)) + 32, h = lines.length * lh + 16;
  let bx = x + 18, by = y + 30 + gap;
  if (bx + w > innerWidth - 8) bx = x - 18 - w;
  if (by + h > innerHeight - 8) by = y - 20 - h;
  bx = Math.max(8, Math.min(bx, innerWidth - 8 - w)); by = Math.max(8, Math.min(by, innerHeight - 8 - h));
  window.buddyCaptionRect = { x: bx, y: by, w, h };
  plate(bx, by, w, h, caption.role === 'user' ? T.muted : T.accent);
  g.fillStyle = caption.role === 'user' ? '#D6D6D6' : T.paper; g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, bx + 19, by + 8 + lh * i + lh / 2 + 1));
  g.restore();
  return { x: bx, y: by, w, h };
}

// Lesson step tracker: an ink plate above the captions bubble (or where it would be without one),
// "Step 2 of 5 · Open the Format menu" with progress dots: done filled, current an accent ring.
function trackerPill(x, y, cap, alpha) {
  const l = lesson, total = l.total || 0;
  const head = l.state === 'planning' ? 'Planning your lesson' : l.state === 'done' ? 'Lesson done' : `Step ${l.step} of ${total}`;
  g.save(); g.globalAlpha = alpha;
  g.font = UI(12, '600');
  let title = l.state === 'done' || l.state === 'planning' ? l.goal : l.title;
  if (title && g.measureText(title).width > 250) { while (title.length > 1 && g.measureText(`${title}…`).width > 250) title = title.slice(0, -1); title = `${title.trimEnd()}…`; }
  const text = title ? `${head} · ${title}` : head;
  const dotsW = total ? total * 11 + 4 : 0, h = 26, w = 18 + dotsW + g.measureText(text).width + 12;
  let bx = cap ? cap.x : x + 18, by = cap ? cap.y - h - 6 : y + 30;
  if (!cap && bx + w > innerWidth - 8) bx = x - 18 - w;
  if (by < 8) by = cap ? cap.y + cap.h + 6 : 8;
  bx = Math.max(8, Math.min(bx, innerWidth - 8 - w)); by = Math.min(by, innerHeight - 8 - h);
  window.buddyTrackerRect = { x: bx, y: by, w, h };
  plate(bx, by, w, h, T.accent);
  for (let i = 0; i < total; i++) {
    const cx = bx + 21 + i * 11, cy = by + h / 2, current = l.state !== 'done' && i === l.step - 1;
    g.beginPath(); g.arc(cx, cy, current ? 3.5 : 3, 0, Math.PI * 2);
    if (current) { g.strokeStyle = T.accent; g.lineWidth = 2; g.stroke(); }
    else { g.fillStyle = l.done?.[i] ? T.paper : 'rgba(249,249,249,0.3)'; g.fill(); }
  }
  g.fillStyle = T.paper; g.textBaseline = 'middle'; g.fillText(text, bx + 18 + dotsW, by + h / 2 + 1);
  g.restore();
}

// Access level, always on the buddy: a band hugging the pointer's outline (or the ASCII plate's): look gray
// thin, ask blue, plan violet double, auto amber dashed and turning with an "AUTO" tag. A full circle around
// the pointer would read as a "play" button, so the circle is kept for the thinking spinner only. The mode's
// letter sits in a small ink badge at the pointer's tail (the plate's lower left corner).
const LEVEL_COLORS = T.levels;
const RING_R = 20;
// Strokes centered on the outline: the fill and the 2.5 px paper outline cover the inner half, so a stroke of
// width w shows (w / 2 - 1.25) px of band outside the outline.
const BANDS = { look: [[7, 'dark'], [5, 'c']], ask: [[10.5, 'dark'], [8, 'c']], plan: [[14.5, 'dark'], [12.5, 'c'], [9, 'dark'], [7, 'c']], auto: [[11.5, 'dark'], [8.5, 'dash']] };
function levelBand(path, level, now) {
  const color = LEVEL_COLORS[level];
  g.save(); g.lineJoin = 'round';
  for (const [w, kind] of BANDS[level] || []) {
    path();
    if (kind === 'dash') { g.setLineDash([5, 3.5]); g.lineDashOffset = calm() ? 0 : -now / 45; }
    g.strokeStyle = kind === 'dark' ? 'rgba(20,20,20,0.7)' : color; g.lineWidth = w; g.stroke(); g.setLineDash([]);
  }
  g.restore();
}
// The AUTO tag (left of anchor, vertically centered) and the mode badge.
function levelTags(tagAt, badgeAt) {
  g.save();
  if (settings.access === 'auto') {
    g.font = MONO(9, '700');
    const w = g.measureText('AUTO').width + 8, tx = tagAt.x - w, ty = tagAt.y - 7;
    g.fillStyle = LEVEL_COLORS.auto; g.beginPath(); g.roundRect(tx, ty, w, 14, 4); g.fill();
    g.strokeStyle = 'rgba(20,20,20,0.7)'; g.lineWidth = 1; g.stroke();
    g.fillStyle = T.ink; g.textBaseline = 'middle'; g.fillText('AUTO', tx + 4, ty + 7.5);
  }
  if (settings.badge) {
    g.beginPath(); g.arc(badgeAt.x, badgeAt.y, 7.5, 0, Math.PI * 2);
    g.fillStyle = T.ink; g.fill(); g.strokeStyle = T.paper; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = T.paper; g.font = MONO(9, '700'); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(settings.badge, badgeAt.x, badgeAt.y + 0.5);
  }
  g.restore();
}

// The plan waiting for its one approval: title, numbered steps and how to answer, above and right of the buddy.
// A text card (a draft to paste, a clipboard result) has plan.lines instead: wrapped, at most CARD_ROWS rows;
// plan.mono (clipboard results, often tables) keeps each line as it is in Cascadia Mono, cut with … when too wide.
const CARD_ROWS = 14, STEP_ROWS = 3;
function planCard(x, y, now, alpha) {
  const lh = 18, pad = 10, left = 19, maxW = 320;
  g.save(); g.globalAlpha = alpha * Math.min(1, (now - plan.t0) / T.motion.base);
  const fit = (text, font) => { g.font = font; let t = text; if (g.measureText(t).width <= maxW) return t; while (t.length > 1 && g.measureText(`${t}…`).width > maxW) t = t.slice(0, -1); return `${t.trimEnd()}…`; };
  const head = fit(plan.lines ? plan.title : `Plan · ${plan.title || 'this task'}`, UI(13, '600'));
  const body = plan.mono ? MONO(12) : UI(13);
  let rows, indent = [];
  if (plan.lines) {
    g.font = body;
    rows = plan.mono ? plan.lines.map(l => fit(l, body)) : plan.lines.flatMap(l => (l.trim() ? wrapLines(t => g.measureText(t).width, l, maxW, 99) : ['']));
    if (rows.length > CARD_ROWS) rows = [...rows.slice(0, CARD_ROWS - 1), `… ${rows.length - CARD_ROWS + 1} more lines`];
  } else {
    // Steps wrap with a hanging indent (up to STEP_ROWS rows each): the plan is approved from this card, so it
    // has to be readable, not cut to one line.
    g.font = UI(13); rows = [];
    plan.steps.forEach((s, i) => {
      const num = `${i + 1}. `, ind = g.measureText(num).width;
      let ls = wrapLines(t => g.measureText(t).width, s, maxW - ind, 99);
      if (ls.length > STEP_ROWS) ls = [...ls.slice(0, STEP_ROWS - 1), fit(ls.slice(STEP_ROWS - 1).join(' '), UI(13))];
      ls.forEach((l, j) => { rows.push(j ? l : num + l); indent.push(j ? ind : 0); });
    });
  }
  const foot = plan.foot || 'Enter ✓ run all · Esc ✕';
  g.font = UI(13, '600'); let w = g.measureText(head).width;
  g.font = body; rows.forEach((r, i) => { w = Math.max(w, (indent[i] || 0) + g.measureText(r).width); });
  g.font = UI(13); w = Math.max(w, g.measureText(foot).width);
  w += left + pad; const h = pad * 2 + lh * (rows.length + 2) + 4;
  let bx = x + 18, by = y - 18 - h;
  if (by < 8) { by = 8; bx = x - 26 - w; }
  if (bx + w > innerWidth - 8) bx = x - 26 - w;
  bx = Math.max(8, Math.min(bx, innerWidth - 8 - w)); by = Math.max(8, Math.min(by, innerHeight - 8 - h));
  window.buddyPlanRect = { x: bx, y: by, w, h };
  plate(bx, by, w, h, plan.lines ? (plan.tone === 'look' ? T.muted : plan.tone === 'auto' ? LEVEL_COLORS.auto : T.accent) : LEVEL_COLORS.plan);
  g.textBaseline = 'middle'; g.fillStyle = T.paper;
  g.font = UI(13, '600'); g.fillText(head, bx + left, by + pad + lh / 2);
  g.font = body; g.fillStyle = '#D6D6D6';
  rows.forEach((r, i) => g.fillText(r, bx + left + (indent[i] || 0), by + pad + lh * (i + 1) + lh / 2));
  g.font = UI(13); g.fillStyle = T.muted; g.fillText(foot, bx + left, by + pad + lh * (rows.length + 1) + lh / 2 + 4);
  g.restore();
}

// The agent strip ('⚙ 2 running · 1 done'): a small ink pill above the buddy, gear in the accent color.
function boardPill(text, alpha) {
  g.save(); g.globalAlpha = alpha; g.font = MONO(11);
  const gear = text.slice(0, 1), rest = text.slice(1), w = g.measureText(text).width + 16, h = 20;
  const bx = Math.max(8, Math.min(buddyBox.x + 14, innerWidth - 8 - w)), by = Math.max(8, buddyBox.y - h - 2);
  window.buddyBoardRect = { x: bx, y: by, w, h };
  g.shadowColor = T.shadow; g.shadowBlur = 6; g.shadowOffsetY = 2;
  g.fillStyle = T.plate; g.beginPath(); g.roundRect(bx, by, w, h, h / 2); g.fill();
  g.shadowColor = 'transparent'; g.strokeStyle = 'rgba(249,249,249,0.5)'; g.lineWidth = 1.2; g.stroke();
  g.textBaseline = 'middle';
  g.fillStyle = T.accent; g.fillText(gear, bx + 8, by + h / 2 + 1);
  g.fillStyle = T.paper; g.fillText(rest, bx + 8 + g.measureText(gear).width, by + h / 2 + 1);
  g.restore();
}

// ---------- the character ----------
// Motifs from the cursor set, drawn on the ring at the pointer's top right (or the plate's corner).
function busyArc(cx, cy, r, now, w = 3) { // 'busy': a dark ring with a sweeping accent arc
  const a = calm() ? -Math.PI / 2 : now / 180;
  g.save(); g.lineCap = 'round';
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.strokeStyle = 'rgba(20,20,20,0.75)'; g.lineWidth = w + 2.5; g.stroke();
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

// The face pill: Cascadia Mono 11 px, paper on an ink plate; while listening it carries live waveform bars.
// flip {right, y}: where the pill goes instead (right edge, center line) when it would run off the right of the display.
function facePill(x, y, face, state, now, flip) {
  g.save(); g.font = MONO(12);
  const bars = state === 'listening', tw = g.measureText(face).width, w = tw + 14 + (bars ? 30 : 0), h = 20;
  if (flip && x + w > innerWidth - 8) { x = flip.right - w; y = flip.y; }
  const top = y - h / 2;
  g.shadowColor = T.shadow; g.shadowBlur = 6; g.shadowOffsetY = 2;
  g.fillStyle = T.plate; g.beginPath(); g.roundRect(x, top, w, h, h / 2); g.fill();
  g.shadowColor = 'transparent'; g.strokeStyle = 'rgba(249,249,249,0.5)'; g.lineWidth = 1.2; g.stroke();
  g.fillStyle = state === 'blocked' ? T.danger : T.paper; g.textBaseline = 'middle'; g.fillText(face, x + 7, y + 1);
  if (bars) {
    levels.shift(); levels.push(level);
    g.fillStyle = T.accent;
    levels.forEach((v, i) => {
      const bh = 3 + v * 12 * (calm() ? 1 : 0.6 + 0.4 * Math.sin(now / 90 + i * 1.3) ** 2);
      g.beginPath(); g.roundRect(x + tw + 12 + i * 5.5, y - bh / 2, 3, bh, 1.5); g.fill();
    });
  }
  g.restore();
  return { x, y: top, w, h };
}

function drawCharacter(state, now, alpha) {
  const ascii = settings.buddyStyle === 'ascii', still = !flight || flight.done;
  const open = state === 'speaking' && !calm() && Math.sin(now / 130) > 0;
  const face = buddyFaces.faceFor(state, { open });
  const { x, y } = body;
  g.save(); g.globalAlpha = alpha;
  if (ascii) {
    // One line on a rounded ink halo plate: a small paper pointer (the hotspot, its tip at (x, y)) then the
    // face. Vector, not a '◤' glyph: that falls back to a font where it reads like an 'r'.
    g.font = MONO(15 * body.scale);
    const ps = 0.55 * body.scale, pw = 17 * ps, ph = 24 * ps, gap = 4 * body.scale;
    const mf = g.measureText(face), pad = 6, base = y + mf.actualBoundingBoxAscent + 1;
    const bottom = Math.max(y + ph, base + mf.actualBoundingBoxDescent);
    const r = { x: x - pad, y: y - pad, w: pw + gap + mf.width + pad * 2, h: bottom - y + pad * 2 };
    const platePath = () => { g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, T.radius.m); };
    if (still) levelBand(platePath, settings.access, now);
    g.shadowColor = T.shadow; g.shadowBlur = 8; g.shadowOffsetY = 2;
    g.fillStyle = T.plate; platePath(); g.fill();
    g.shadowColor = 'transparent'; g.strokeStyle = T.paper; g.lineWidth = 2.5; g.stroke();
    g.fillStyle = state === 'blocked' ? T.danger : T.paper; g.textBaseline = 'alphabetic';
    g.save(); g.translate(x, y); g.lineJoin = 'round'; pointerPath(ps); g.fill(); g.restore();
    g.fillText(face, x + pw + gap, base);
    if (still) {
      levelTags({ x: r.x - 8, y: r.y + r.h / 2 }, { x: r.x - 2, y: r.y + r.h + 2 });
      if (state === 'thinking') { disc(r.x + r.w, r.y, 7, T.ink); busyArc(r.x + r.w, r.y, 4, now, 2.2); }
      else motif(state, { x: r.x + r.w, y: r.y }, now);
    }
    buddyBox = { x: r.x - 12, y: r.y - 12, w: r.w + 24, h: r.h + 24 };
  } else {
    const sc = body.scale * (mode === 'speaking' && !calm() ? 1 + Math.sin(now / 140) * 0.04 : 1);
    const c = onPointer(...PTR_C);
    if (still) {
      g.save(); g.translate(x, y); g.rotate(body.angle); levelBand(() => pointerPath(sc), settings.access, now); g.restore();
    }
    if (state === 'thinking' && still) busyArc(c.x, c.y, RING_R, now, 2.6); // 'busy': a spinner around the pointer
    drawPointer(x, y, { scale: sc, angle: body.angle });
    let box = { x: x - 10, y: y - 10, w: 37, h: 46 };
    if (still) {
      const tip = onPointer(18.5, 2), tail = onPointer(-3, 27.5);
      levelTags({ x: x - 9, y: y + 10 }, tail);
      motif(state, tip, now);
      const pill = facePill(x + 26, y + 13, face, state, now, { right: x - 6, y: y - 16 }); // flipped: up-left of the tip, clear of the AUTO tag
      const left = Math.min(box.x, pill.x), right = Math.max(box.x + box.w, pill.x + pill.w), top = Math.min(box.y, pill.y);
      box = { x: left, y: top, w: right - left, h: Math.max(box.y + box.h, pill.y + pill.h) - top };
    }
    buddyBox = box;
  }
  g.restore();
}

function draw(now) {
  drawScene(now);
  g.globalAlpha = 1;
  buddyGhost.label(now); // after the buddy: its pill keeps off this frame's buddy and face pill
}
function drawScene(now) {
  update(now);
  const dt = now - (lastNow || now); lastNow = now;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.globalAlpha = 1;
  g.clearRect(0, 0, innerWidth, innerHeight);
  buddyInk.draw(now);
  buddyTracer.draw(g, now);
  buddyGhost.draw(now);
  const capA = captionAlpha(now);
  if (caption && capA <= 0 && mode === 'idle') caption = null;
  // Transient buddy: fade in fast (~150 ms) when a turn starts, out (~300 ms) 1 s after it is fully quiet.
  const strip = boardText(flags.board, settings.boardVisible); // shown while agents run (and in Dev mode while tasks exist)
  const busy = mode !== 'idle' || target || flight || capA > 0 || hint || lesson || plan || strip;
  if (busy) quietSince = now;
  const wanted = buddyWanted({ alwaysShow: settings.alwaysShow, mode, target, flight, caption: capA > 0, hint, lesson: !!lesson || !!plan || !!strip, quietSince, now });
  bodyAlpha = wanted ? Math.min(1, bodyAlpha + dt / 150) : Math.max(0, bodyAlpha - dt / 300);
  if (!body.visible || bodyAlpha <= 0) return;
  const { x, y } = body;
  const alpha = bodyAlpha * body.fade;
  g.globalAlpha = alpha;
  const cap = capA > 0 ? captionBubble(x, y, capA * alpha, lesson ? 30 : 0) : null;
  if (lesson) trackerPill(x, y, cap, alpha);
  if (plan) planCard(x, y, now, alpha);
  const state = buddyFaces.buddyState({ mode, ...flags, pointing: !!target });
  drawCharacter(state, now, alpha);
  if (strip && !plan && !target && (!flight || flight.done)) boardPill(strip, alpha);
  if (target && (!flight || flight.done)) {
    if (target.step) { reserve('point-badge', { x: x - 29, y: y - 29, w: 22, h: 22 }); badge(x - 18, y - 18, target.step); }
    const text = target.step && target.label ? `${target.step} · ${target.label}` : target.label;
    if (text) bubble(x, y, text, 'point');
  }
  if (hint && !target) bubble(x, y, hint, undefined, flags.blocked ? 'danger' : undefined);
}

buddyInk.init(g, { bubble, badge, reserve, forget, labelRects, ease, bez });
buddyGhost.init(g, { bubble, forget, reserve, box: () => buddyBox, pointer: drawPointer, anchor: () => (body.visible ? { x: body.x, y: body.y } : cursor) });
(function loop(now) { draw(now); requestAnimationFrame(loop); })(performance.now());
