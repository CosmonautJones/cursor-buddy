// Generates assets/icon.png (64px tray icon) with no image dependencies: the buddy's rounded pointer in the
// cursor-set look (ink fill, thick paper outline, soft drop shadow).
// `node scripts/make-icon.js 256` writes assets/icon-256.png for the packaged exe.
// `node scripts/make-icon.js tray` writes assets/tray-<level>.png: the 64px icon with an access-level badge
// (look gray, ask blue, plan violet, auto amber) in the lower right corner, as the tray shows it.
const zlib = require('node:zlib'), fs = require('node:fs'), path = require('node:path');
const TRAY = process.argv[2] === 'tray';
const S = TRAY ? 64 : Number(process.argv[2]) || 64, k = S / 64;
const BADGES = { look: [0x9A, 0xA0, 0xA6], ask: [0x3A, 0x8D, 0xFF], plan: [0xA7, 0x8B, 0xFA], auto: [0xFF, 0xB2, 0x24] };
const INK = [0x1F, 0x1F, 0x1F], PAPER = [0xF9, 0xF9, 0xF9];

// The pointer: a fat triangle (tip top left, as in the overlay) with rounded corners: the triangle shrunk
// about its incenter by the corner radius, then grown back by it as a distance.
const TRI = [[15, 6], [15, 54], [48, 38]].map(([x, y]) => [x * k, y * k]), ROUND = 3.5 * k, OUTLINE = 3 * k;
const side = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const [A, B, C] = TRI, la = side(B, C), lb = side(C, A), lc = side(A, B), per = la + lb + lc;
const inc = [(la * A[0] + lb * B[0] + lc * C[0]) / per, (la * A[1] + lb * B[1] + lc * C[1]) / per];
const area = Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1])) / 2, rIn = 2 * area / per;
const INNER = TRI.map(([x, y]) => [inc[0] + (x - inc[0]) * (1 - ROUND / rIn), inc[1] + (y - inc[1]) * (1 - ROUND / rIn)]);
function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
// Signed distance to the rounded pointer (negative inside).
function sd(px, py) {
  const d = Math.min(...INNER.map((a, i) => segDist(px, py, a, INNER[(i + 1) % 3])));
  const cross = (a, b) => (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
  const s = INNER.map((a, i) => cross(a, INNER[(i + 1) % 3]));
  const inside = s.every(v => v >= 0) || s.every(v => v <= 0);
  return (inside ? -d : d) - ROUND;
}
// One sample's color [r, g, b, a] (a 0..1): ink inside, paper outline straddling the edge, shadow below.
function sample(x, y, badge) {
  if (badge) {
    const r = Math.hypot(x - 48 * k, y - 48 * k);
    if (r <= 10.5 * k) return [...badge, 1];
    if (r <= 13 * k) return [...PAPER, 1];
    if (r <= 15 * k) return [...INK, 1];
  }
  const d = sd(x, y);
  if (d <= -OUTLINE / 2) return [...INK, 1];
  if (d <= OUTLINE) return [...PAPER, 1];
  const ds = sd(x, y - 2 * k) - OUTLINE; // the shadow: the outlined shape, 2 px lower, fading over 4 px
  return ds < 4 * k ? [0, 0, 0, 0.45 * (1 - Math.max(0, ds) / (4 * k))] : [0, 0, 0, 0];
}

function icon(badge) {
  const px = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let r = 0, gr = 0, b = 0, a = 0; // 4x4 supersampling, premultiplied
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const c = sample(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4, badge);
      r += c[0] * c[3]; gr += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
    }
    const i = (y * S + x) * 4;
    if (a) { px[i] = Math.round(r / a); px[i + 1] = Math.round(gr / a); px[i + 2] = Math.round(b / a); }
    px[i + 3] = Math.round(255 * a / 16);
  }
  const raw = Buffer.alloc(S * (S * 4 + 1));
  for (let y = 0; y < S; y++) px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const assets = path.join(__dirname, '..', 'assets');
if (TRAY) for (const [level, color] of Object.entries(BADGES)) fs.writeFileSync(path.join(assets, `tray-${level}.png`), icon(color));
else fs.writeFileSync(path.join(assets, S === 64 ? 'icon.png' : `icon-${S}.png`), icon(null));
