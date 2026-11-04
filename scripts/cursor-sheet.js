// Design reference only: renders a Windows cursor set (.cur/.ani are ICO containers with 32-bpp BMP entries)
// to PNG contact sheets, each glyph over a dark and a light band. The cursor set itself is not committed.
// Usage: node scripts/cursor-sheet.js "<cursor set>\dark" test-results/cursor-set
const fs = require('fs'), path = require('path'), zlib = require('zlib');

function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// Decode one ICO/CUR file buffer -> [{w,h,rgba,hot}]
function decodeIco(buf) {
  const count = buf.readUInt16LE(4), out = [];
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16; let w = buf[e] || 256, h = buf[e + 1] || 256;
    const hx = buf.readUInt16LE(e + 4), hy = buf.readUInt16LE(e + 6);
    const size = buf.readUInt32LE(e + 8), off = buf.readUInt32LE(e + 12);
    const d = buf.subarray(off, off + size);
    if (d.readUInt32BE(0) === 0x89504e47) { out.push({ w, h, png: d, hot: [hx, hy] }); continue; }
    const bw = d.readInt32LE(4), bh = d.readInt32LE(8) / 2, bpp = d.readUInt16LE(14), hs = d.readUInt32LE(0);
    if (bpp !== 32) { out.push({ w: bw, h: bh, bpp, hot: [hx, hy] }); continue; }
    const rgba = Buffer.alloc(bw * bh * 4);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const s = hs + ((bh - 1 - y) * bw + x) * 4, t = (y * bw + x) * 4;
      rgba[t] = d[s + 2]; rgba[t + 1] = d[s + 1]; rgba[t + 2] = d[s]; rgba[t + 3] = d[s + 3];
    }
    out.push({ w: bw, h: bh, rgba, hot: [hx, hy] });
  }
  return out;
}
function aniFrames(buf) { const frames = []; let i = 12; const walk = (start, end) => { let p = start; while (p + 8 <= end) { const id = buf.toString('ascii', p, p + 4), len = buf.readUInt32LE(p + 4); if (id === 'LIST') walk(p + 12, p + 8 + len); else if (id === 'icon') frames.push(buf.subarray(p + 8, p + 8 + len)); p += 8 + len + (len & 1); } }; walk(i, buf.length); return frames; }
// Composite frames into a sheet over a checker-ish mid gray and a white strip to judge outline
function sheet(imgs, out) {
  const cell = 132, cols = Math.min(imgs.length, 8), rows = Math.ceil(imgs.length / cols);
  const W = cols * cell, H = rows * cell * 2, rgba = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = (y * W + x) * 4, light = Math.floor(y / cell) % 2 === 1; const v = light ? 235 : 70; rgba[t] = v; rgba[t + 1] = v; rgba[t + 2] = v; rgba[t + 3] = 255; }
  imgs.forEach((im, k) => {
    if (!im.rgba) return;
    for (const band of [0, 1]) {
      const ox = (k % cols) * cell + 2, oy = (Math.floor(k / cols) * 2 + band) * cell + 2;
      for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
        const s = (y * im.w + x) * 4, t = ((oy + y) * W + ox + x) * 4, a = im.rgba[s + 3] / 255;
        for (let c = 0; c < 3; c++) rgba[t + c] = Math.round(im.rgba[s + c] * a + rgba[t + c] * (1 - a));
      }
    }
  });
  fs.writeFileSync(out, png(W, H, rgba));
}
const [src, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const all = [];
(function walk(dir) { for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(cur|ani)$/i.test(f)) all.push(p); } })(src);
const singles = [];
for (const p of all) {
  const buf = fs.readFileSync(p), name = path.relative(src, p).replace(/[\\/]/g, '_');
  if (/\.ani$/i.test(p)) {
    const frames = aniFrames(buf).map(f => decodeIco(f)[0]);
    console.log(name, 'frames', frames.length, frames[0] && `${frames[0].w}x${frames[0].h} bpp${frames[0].bpp || 32} hot ${frames[0].hot}`);
    const step = Math.max(1, Math.floor(frames.length / 16));
    sheet(frames.filter((_, i) => i % step === 0).slice(0, 16), path.join(outDir, name + '.png'));
  } else {
    const ims = decodeIco(buf); console.log(name, ims.map(i => `${i.w}x${i.h} hot ${i.hot}${i.png ? ' png' : ''}`).join(', '));
    singles.push(ims.filter(i=>i.rgba).sort((a,b)=>b.w-a.w)[0]);
  }
}
sheet(singles, path.join(outDir, 'all-cursors.png'));
console.log('order:', all.filter(p => /\.cur$/i.test(p)).map(p => path.basename(p)).join(' '));

