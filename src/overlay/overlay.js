// Draws the buddy: a glowing blue triangle that rides next to the cursor, shows a
// waveform while listening, a spinner while thinking, and flies off to point at things.
const canvas = document.getElementById('c');
const g = canvas.getContext('2d');
const BLUE = '#3b82f6', BLUE_LIGHT = '#93c5fd';
const OFFSET = { x: 22, y: 18 };

let dpr = 1, cursor = null, mode = 'idle', level = 0, levels = new Array(5).fill(0), hint = '';
// Buddy body position/rotation; animates between "follow cursor" and "at target".
const body = { x: -100, y: -100, angle: -0.35, scale: 1, visible: false };
let flight = null;   // {from, to, ctrl, t0, dur, back}
let target = null;   // {x, y, label}
let settings = { captions: true, alwaysShow: true };
let caption = null;  // {role, text, updatedAt}
let lesson = null;   // {state, goal, step, total, title, done[]} while a lesson runs
let idleAt = 0, quietSince = -Infinity, bodyAlpha = 1, lastNow = 0;
const CAPTION_HOLD = 6000, CAPTION_FADE = 400;

function resize() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
}
addEventListener('resize', resize); resize();

buddy.on('cursor', c => { cursor = c; });
buddy.on('state', s => {
  if (s.mode === 'idle' && mode !== 'idle') idleAt = performance.now();
  mode = s.mode; hint = s.hint || '';
});
buddy.on('settings', s => { settings = { ...settings, ...s }; if (!settings.alwaysShow && bodyAlpha === 1 && mode === 'idle') bodyAlpha = 0; });
buddy.on('caption', c => {
  if (!c || !c.text) return;
  const text = c.append && caption?.role === c.role ? `${caption.text} ${c.text}` : c.text;
  caption = { role: c.role, text, updatedAt: performance.now() };
});
buddy.on('caption-clear', () => { caption = null; });
buddy.on('lesson', l => { lesson = l; });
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
  flight = { from, to, ctrl, t0: performance.now(), dur: Math.max(380, Math.min(950, dist * 0.9)), back };
}

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const bez = (a, c, b, t) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;

function update(now) {
  if (flight) {
    const raw = Math.min(1, (now - flight.t0) / flight.dur), t = ease(raw);
    const { from, ctrl, to } = flight;
    const x = bez(from.x, ctrl.x, to.x, t), y = bez(from.y, ctrl.y, to.y, t);
    const t2 = Math.min(1, t + 0.02);
    const nx = bez(from.x, ctrl.x, to.x, t2), ny = bez(from.y, ctrl.y, to.y, t2);
    if (raw < 0.98) body.angle = Math.atan2(ny - y, nx - x) - Math.PI * 0.75 + Math.PI / 2;
    body.x = x; body.y = y; body.scale = 1 + Math.sin(raw * Math.PI) * 0.45; body.visible = true;
    if (raw >= 1) { flight.back ? (flight = null) : (flight.done = true); }
    if (flight?.done) { body.angle = -0.35; body.scale = 1; }
    return;
  }
  if (target) { body.x = target.x; body.y = target.y; body.visible = true; return; }
  if (cursor) {
    const tx = cursor.x + OFFSET.x, ty = cursor.y + OFFSET.y;
    if (!body.visible) { body.x = tx; body.y = ty; }
    // Springy follow so it feels alive but never lags far behind.
    body.x += (tx - body.x) * 0.45; body.y += (ty - body.y) * 0.45;
    body.angle += (-0.35 - body.angle) * 0.2; body.scale += (1 - body.scale) * 0.2;
    body.visible = true;
  } else body.visible = false;
}

function triangle(x, y, size, angle, alpha) {
  g.save(); g.translate(x, y); g.rotate(angle); g.globalAlpha = alpha;
  g.shadowColor = BLUE; g.shadowBlur = 16;
  g.beginPath(); g.moveTo(0, -size); g.lineTo(size * 0.78, size * 0.7); g.lineTo(-size * 0.78, size * 0.7); g.closePath();
  const grad = g.createLinearGradient(0, -size, 0, size);
  grad.addColorStop(0, BLUE_LIGHT); grad.addColorStop(1, BLUE);
  g.fillStyle = grad; g.fill();
  g.restore();
}

// Label registry: every keyed label is placed once (avoiding other labels, badges, marks and the
// buddy) and keeps its spot until its mark or point goes away. Unkeyed bubbles (hints) are not stored.
const labels = new Map(); // key -> {text, rect}
const forget = pred => { for (const k of [...labels.keys()]) if (pred(k)) labels.delete(k); };
const forgetPoint = () => forget(k => k === 'point' || k === 'point-badge');
const reserve = (key, rect) => { if (!labels.has(key)) labels.set(key, { text: '', rect }); };
const labelRects = () => [...labels.values()].map(l => l.rect);
window.buddyLabels = labelRects; // the preview counts overlaps from this

function bubble(x, y, text, key) {
  g.save();
  g.font = '600 13px "Segoe UI", system-ui, sans-serif';
  const w = g.measureText(text).width + 20, h = 26;
  let placed = key && labels.get(key);
  if (!placed || placed.text !== text) {
    const others = [...labels].filter(([k]) => k !== key).map(([, l]) => l.rect);
    const avoid = [...others, ...buddyInk.obstacles(), { x: body.x - 12, y: body.y - 12, w: 24, h: 24 }];
    placed = { text, rect: buddyLayout.placeLabel({ x, y }, { w, h }, avoid, { x: 8, y: 8, w: innerWidth - 16, h: innerHeight - 16 }, 12) };
    if (key) labels.set(key, placed);
  }
  const bx = placed.rect.x, by = placed.rect.y;
  g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 10;
  g.fillStyle = BLUE; g.beginPath(); g.roundRect(bx, by, w, h, 13); g.fill();
  g.shadowBlur = 0; g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, bx + 10, by + h / 2 + 1);
  g.restore();
}

// Numbered step badge: a 20 px blue disc with a white number (p scales it in).
function badge(x, y, n, p = 1) {
  g.save(); g.translate(x, y); g.scale(p, p);
  g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 6;
  g.fillStyle = '#2563eb'; g.beginPath(); g.arc(0, 0, 10, 0, Math.PI * 2); g.fill();
  g.shadowBlur = 0; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
  g.fillStyle = '#fff'; g.font = '700 12px "Segoe UI", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), 0, 1);
  g.restore();
}

// Caption opacity: full while a turn runs, fading out 6 s after it goes idle (or after the last update).
function captionAlpha(now) {
  if (!caption || !settings.captions) return 0;
  if (mode !== 'idle') return 1;
  const quiet = now - Math.max(idleAt, caption.updatedAt) - CAPTION_HOLD;
  return quiet <= 0 ? 1 : Math.max(0, 1 - quiet / CAPTION_FADE);
}

// gap: room kept between the buddy and a bubble below it (for the lesson tracker).
function captionBubble(x, y, alpha, gap = 0) {
  const lines = wrapLines(t => g.measureText(t).width, (caption.role === 'user' ? 'you: ' : '') + caption.text, 310, 4);
  if (!lines.length) return;
  g.save(); g.globalAlpha = alpha;
  g.font = '13px "Segoe UI", system-ui, sans-serif';
  const lh = 18, w = Math.max(...lines.map(l => g.measureText(l).width)) + 30, h = lines.length * lh + 14;
  let bx = x + 18, by = y + 20 + gap;
  if (bx + w > innerWidth - 8) bx = x - 18 - w;
  if (by + h > innerHeight - 8) by = y - 20 - h;
  bx = Math.max(8, Math.min(bx, innerWidth - 8 - w)); by = Math.max(8, Math.min(by, innerHeight - 8 - h));
  window.buddyCaptionRect = { x: bx, y: by, w, h };
  g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 10;
  g.fillStyle = 'rgba(15,23,42,0.86)'; g.beginPath(); g.roundRect(bx, by, w, h, 10); g.fill();
  g.shadowBlur = 0; g.fillStyle = caption.role === 'user' ? BLUE_LIGHT : BLUE;
  g.beginPath(); g.roundRect(bx + 7, by + 8, 3, h - 16, 1.5); g.fill();
  g.fillStyle = '#fff'; g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, bx + 18, by + 7 + lh * i + lh / 2 + 1));
  g.restore();
  return { x: bx, y: by, w, h };
}

// Lesson step tracker: a buddy-blue pill above the captions bubble (or where it would be without one),
// "Step 2 of 5 · Open the Format menu" with progress dots: done filled, current ringed.
function trackerPill(x, y, cap, alpha) {
  const l = lesson, total = l.total || 0;
  const head = l.state === 'planning' ? 'Planning your lesson' : l.state === 'done' ? 'Lesson done' : `Step ${l.step} of ${total}`;
  g.save(); g.globalAlpha = alpha;
  g.font = '600 12px "Segoe UI", system-ui, sans-serif';
  let title = l.state === 'done' || l.state === 'planning' ? l.goal : l.title;
  if (title && g.measureText(title).width > 250) { while (title.length > 1 && g.measureText(`${title}…`).width > 250) title = title.slice(0, -1); title = `${title.trimEnd()}…`; }
  const text = title ? `${head} · ${title}` : head;
  const dotsW = total ? total * 11 + 4 : 0, h = 24, w = 12 + dotsW + g.measureText(text).width + 12;
  let bx = cap ? cap.x : x + 18, by = cap ? cap.y - h - 6 : y + 20;
  if (!cap && bx + w > innerWidth - 8) bx = x - 18 - w;
  if (by < 8) by = cap ? cap.y + cap.h + 6 : 8;
  bx = Math.max(8, Math.min(bx, innerWidth - 8 - w)); by = Math.min(by, innerHeight - 8 - h);
  window.buddyTrackerRect = { x: bx, y: by, w, h };
  g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 10;
  g.fillStyle = '#2563eb'; g.beginPath(); g.roundRect(bx, by, w, h, 12); g.fill();
  g.shadowBlur = 0;
  for (let i = 0; i < total; i++) {
    const cx = bx + 15 + i * 11, cy = by + h / 2, current = l.state !== 'done' && i === l.step - 1;
    g.beginPath(); g.arc(cx, cy, current ? 3.5 : 3, 0, Math.PI * 2);
    if (current) { g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.stroke(); }
    else { g.fillStyle = l.done?.[i] ? '#fff' : 'rgba(255,255,255,0.35)'; g.fill(); }
  }
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, bx + 12 + dotsW, by + h / 2 + 1);
  g.restore();
}

function draw(now) {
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
  const busy = mode !== 'idle' || target || flight || capA > 0 || hint || lesson;
  if (busy) quietSince = now;
  const wanted = buddyWanted({ alwaysShow: settings.alwaysShow, mode, target, flight, caption: capA > 0, hint, lesson: !!lesson, quietSince, now });
  bodyAlpha = wanted ? Math.min(1, bodyAlpha + dt / 150) : Math.max(0, bodyAlpha - dt / 300);
  if (!body.visible || bodyAlpha <= 0) return;
  const { x, y } = body;
  const pulse = mode === 'speaking' ? 1 + Math.sin(now / 140) * 0.08 : 1;
  g.globalAlpha = bodyAlpha;
  const cap = capA > 0 ? captionBubble(x, y, capA * bodyAlpha, lesson ? 30 : 0) : null;
  if (lesson) trackerPill(x, y, cap, bodyAlpha);

  if (mode === 'listening' && !target) {
    // Live waveform bars in place of the triangle.
    levels.shift(); levels.push(level);
    g.save(); g.globalAlpha = bodyAlpha; g.shadowColor = BLUE; g.shadowBlur = 12; g.fillStyle = BLUE;
    levels.forEach((v, i) => {
      const h = 5 + v * 26 * (0.6 + 0.4 * Math.sin(now / 90 + i * 1.3) ** 2);
      g.beginPath(); g.roundRect(x - 13 + i * 6, y - h / 2, 4, h, 2); g.fill();
    });
    g.restore();
    return;
  }
  triangle(x, y, 9 * body.scale * pulse, body.angle, bodyAlpha);
  if (mode === 'thinking' && !flight && !target) {
    g.save(); g.strokeStyle = BLUE_LIGHT; g.lineWidth = 2.2; g.lineCap = 'round'; g.shadowColor = BLUE; g.shadowBlur = 8;
    const a = now / 180;
    g.beginPath(); g.arc(x, y + 1, 16, a, a + Math.PI * 1.2); g.stroke(); g.restore();
  }
  if (target && (!flight || flight.done)) {
    if (target.step) { reserve('point-badge', { x: x - 29, y: y - 29, w: 22, h: 22 }); badge(x - 18, y - 18, target.step); }
    const text = target.step && target.label ? `${target.step} · ${target.label}` : target.label;
    if (text) bubble(x, y, text, 'point');
  }
  if (hint && !target) bubble(x, y, hint);
}

buddyInk.init(g, { bubble, badge, reserve, forget, labelRects, ease, bez });
buddyGhost.init(g, { bubble, forget, anchor: () => (body.visible ? { x: body.x, y: body.y } : cursor) });
(function loop(now) { draw(now); requestAnimationFrame(loop); })(performance.now());
