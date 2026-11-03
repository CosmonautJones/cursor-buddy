// Generates assets/icon.png (64px tray icon, blue triangle) with no image dependencies.
// `node scripts/make-icon.js 256` writes assets/icon-256.png for the packaged exe.
const zlib = require('node:zlib'), fs = require('node:fs'), path = require('node:path');
const S = Number(process.argv[2]) || 64, k = S / 64, px = Buffer.alloc(S * S * 4);
const inTri = (x, y) => { // triangle pointing up-left like a cursor
  const ax = 10 * k, ay = 8 * k, bx = 54 * k, by = 30 * k, cx = 26 * k, cy = 56 * k;
  const d = (x1, y1, x2, y2) => (x - x2) * (y1 - y2) - (x1 - x2) * (y - y2);
  const d1 = d(ax, ay, bx, by), d2 = d(bx, by, cx, cy), d3 = d(cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  let hits = 0; for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) hits += inTri(x + sx / 4, y + sy / 4);
  const i = (y * S + x) * 4, t = y / S;
  px[i] = Math.round(147 - 88 * t); px[i + 1] = Math.round(197 - 67 * t); px[i + 2] = Math.round(253 - 7 * t); px[i + 3] = Math.round(255 * hits / 16);
}
const raw = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
fs.writeFileSync(path.join(__dirname, '..', 'assets', S === 64 ? 'icon.png' : `icon-${S}.png`), png);
