// Screenshot pixels -> overlay DIPs for points and marks, and the zoom lens crop (shared by main and the preview).
const { zoomSource, cropRect } = require('./overlay/layout');

function mapPoint(point, screens) {
  const shot = screens[(point.screen || 1) - 1] || screens[0];
  if (!shot) return null;
  const b = shot.display.bounds;
  const x = Math.max(4, Math.min(b.width - 4, point.x * b.width / shot.width));
  const y = Math.max(4, Math.min(b.height - 4, point.y * b.height / shot.height));
  return { displayId: shot.display.id, x, y, label: point.label };
}

// Converts an annotation from screenshot pixels to overlay-local DIPs.
function mapMark(mark, screens) {
  if (mark.kind === 'sketch') {
    const shot = screens.find(s => s.hasCursor) || screens[0];
    if (!shot) return null;
    const b = shot.display.bounds;
    return { ...mark, displayId: shot.display.id, anchorX: shot.cursorX * b.width / shot.width, anchorY: shot.cursorY * b.height / shot.height };
  }
  const shot = screens[(mark.screen || 1) - 1] || screens[0];
  if (!shot) return null;
  const b = shot.display.bounds, kx = b.width / shot.width, ky = b.height / shot.height;
  const out = { ...mark, displayId: shot.display.id };
  if ('x' in mark) { out.x = mark.x * kx; out.y = mark.y * ky; if ('r' in mark) out.r = mark.r * (kx + ky) / 2; }
  else { out.x1 = mark.x1 * kx; out.y1 = mark.y1 * ky; out.x2 = mark.x2 * kx; out.y2 = mark.y2 * ky; }
  if (mark.pts) out.pts = mark.pts.map(([x, y]) => [x * kx, y * ky]);
  return out;
}

// A zoom mark carries a crop of its source (+20 %) from the shot's thumbnail (without the user's ink) for the lens,
// and that crop's box in overlay DIPs (SPEC §10.5).
function withCrop(raw, mapped, screens) {
  if (!mapped || !(raw.forms || []).includes('zoom')) return mapped;
  const shot = screens[(raw.screen || 1) - 1] || screens[0];
  if (!shot?.image) return mapped;
  const r = cropRect(zoomSource(raw), shot.width, shot.height);
  if (r.w < 4 || r.h < 4) return mapped;
  const kx = shot.display.bounds.width / shot.width, ky = shot.display.bounds.height / shot.height;
  const jpg = shot.image.crop({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) }).toJPEG(85);
  return { ...mapped, crop: `data:image/jpeg;base64,${jpg.toString('base64')}`, cropBox: { x: r.x * kx, y: r.y * ky, w: r.w * kx, h: r.h * ky } };
}

module.exports = { mapPoint, mapMark, withCrop };
