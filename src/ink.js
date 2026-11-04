// Tracer: the user's own ink, drawn while push-to-talk is held. Maps strokes from overlay DIPs to
// screenshot pixels, burns them into the screenshot and describes them in words. Pure, unit tested.

const ORANGE = { r: 249, g: 115, b: 22 };

const pathLength = pts => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

// Display-local DIPs -> image px (the inverse of mapMark), clamped to the image.
function strokeToImage(points, bounds, shot) {
  const kx = shot.width / bounds.width, ky = shot.height / bounds.height;
  const clamp = (v, max) => Math.max(0, Math.min(max - 1, Math.round(v)));
  return points.map(([x, y]) => [clamp(x * kx, shot.width), clamp(y * ky, shot.height)]);
}

// Stamps filled discs every <= radius px along each stroke into a BGRA buffer, in place.
function rasterizeStrokes(bgra, w, h, strokes, color = ORANGE, radius = 3) {
  const disc = (cx, cy) => {
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(h - 1, Math.ceil(cy + radius)); y++)
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(w - 1, Math.ceil(cx + radius)); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > radius * radius) continue;
        const i = (y * w + x) * 4;
        bgra[i] = color.b; bgra[i + 1] = color.g; bgra[i + 2] = color.r; bgra[i + 3] = 255;
      }
  };
  for (const pts of strokes) {
    if (pts.length) disc(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], n = Math.ceil(Math.hypot(bx - ax, by - ay) / radius);
      for (let k = 1; k <= n; k++) disc(ax + (bx - ax) * k / n, ay + (by - ay) * k / n);
    }
  }
  return bgra;
}

// What kind of mark a stroke (image px) is: circle, underline, line or scribble (a closed scribble is a loop).
function describeStroke(pts) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x1 = Math.min(...xs), y1 = Math.min(...ys), x2 = Math.max(...xs), y2 = Math.max(...ys);
  const w = x2 - x1, h = y2 - y1, diag = Math.hypot(w, h);
  const [sx, sy] = pts[0], [ex, ey] = pts[pts.length - 1], chord = Math.hypot(ex - sx, ey - sy);
  const closed = chord < 0.25 * diag;
  const r = Math.round;
  if (closed && Math.max(w, h) < 2 * Math.min(w, h)) return { kind: 'circle', cx: r(x1 + w / 2), cy: r(y1 + h / 2), r: r((w + h) / 4) };
  if (!closed && h < 0.25 * w) { const y = r(ys.reduce((a, b) => a + b, 0) / ys.length); return { kind: 'underline', x1, y1: y, x2, y2: y }; }
  if (!closed && pathLength(pts) < 1.3 * chord) return { kind: 'line', x1: sx, y1: sy, x2: ex, y2: ey };
  return { kind: 'scribble', x1, y1, x2, y2, ...(closed && { closed: true }) };
}

function phrase(d) {
  const p = (x, y) => `(${x},${y})`;
  if (d.kind === 'circle') return `circled around ${p(d.cx, d.cy)} r≈${d.r}`;
  if (d.kind === 'underline') return `underlined from ${p(d.x1, d.y1)} to ${p(d.x2, d.y2)}`;
  if (d.kind === 'line') return `drew a line from ${p(d.x1, d.y1)} to ${p(d.x2, d.y2)}`;
  return `${d.closed ? 'circled the area' : 'scribbled over'} ${p(d.x1, d.y1)} to ${p(d.x2, d.y2)}`;
}

// strokesByScreen[i] = descriptions on screen i+1. '' when there is no ink.
function inkSentence(strokesByScreen) {
  const parts = [];
  strokesByScreen.forEach((ds, i) => { if (ds?.length) parts.push(`screen${i + 1}${parts.length ? '' : ' while talking'}: ${ds.map(phrase).join('; ')}`); });
  return parts.length ? `The user drew on ${parts.join('; and on ')}.` : '';
}

// Burns display-local DIP strokes into a capture thumbnail (nativeImage passed in to keep this file
// free of electron). Returns the image to send and the stroke descriptions.
function inkThumbnail(thumb, strokes, bounds, nativeImage) {
  const { width, height } = thumb.getSize();
  const img = strokes.map(s => strokeToImage(s, bounds, { width, height }));
  const buf = rasterizeStrokes(thumb.toBitmap(), width, height, img); // BGRA on Windows
  return { image: nativeImage.createFromBitmap(buf, { width, height }), ink: img.map(describeStroke) };
}

module.exports = { ORANGE, pathLength, strokeToImage, rasterizeStrokes, describeStroke, inkSentence, inkThumbnail };
