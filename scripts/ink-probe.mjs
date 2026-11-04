// Real Codex check that user ink reaches the model (1 call on your ChatGPT allowance): burns an orange
// loop around the WO-1043 row into the synthetic screenshot, asks "what is this one about?" and expects
// the answer to be about WO-1043 / Replace bearing. Writes test-results/ink-probe.png (what the model saw).
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import zlib from 'node:zlib';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('../src/prompt.js');
const { rasterizeStrokes, describeStroke } = require('../src/ink.js');

// Minimal PNG decode (8-bit RGB/RGBA, not interlaced) to BGRA, and encode back.
function decodePng(buf) {
  let pos = 8, w, h, type; const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), name = buf.toString('ascii', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9]; if (data[8] !== 8 || data[12]) throw new Error('unsupported png'); }
    if (name === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(stride * h), out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? px[y * stride + i - bpp] : 0, b = y ? px[(y - 1) * stride + i] : 0, c = i >= bpp && y ? px[(y - 1) * stride + i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[y * stride + i] = (row[i] + pred) & 255;
    }
    for (let x = 0; x < w; x++) { const s = y * stride + x * bpp, d = (y * w + x) * 4; out[d] = px[s + 2]; out[d + 1] = px[s + 1]; out[d + 2] = px[s]; out[d + 3] = 255; }
  }
  return { w, h, bgra: out };
}
function encodePng(w, h, bgra) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = (y * w + x) * 4, d = y * (w * 3 + 1) + 1 + x * 3; raw[d] = bgra[s + 2]; raw[d + 1] = bgra[s + 1]; raw[d + 2] = bgra[s]; }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = ~0; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const chunk = (name, data) => { const len = Buffer.alloc(4), body = Buffer.concat([Buffer.from(name, 'ascii'), data]), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(body)); return Buffer.concat([len, body, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const { w, h, bgra } = decodePng(readFileSync(new URL('../test/fixtures/synthetic-screen.png', import.meta.url)));
const loop = Array.from({ length: 49 }, (_, i) => { const a = -2.4 + (i / 48) * Math.PI * 2.05; return [Math.round(222 + Math.cos(a) * 175), Math.round(390 + Math.sin(a) * 30)]; });
rasterizeStrokes(bgra, w, h, [loop]);
const png = encodePng(w, h, bgra);
mkdirSync(new URL('../test-results/', import.meta.url), { recursive: true });
writeFileSync(new URL('../test-results/ink-probe.png', import.meta.url), png);

const shot = { width: w, height: h, hasCursor: true, cursorX: 640, cursorY: 300, ink: [describeStroke(loop)] };
const text = buildUserText('what is this one about?', [], [shot]);
console.log(text);
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
const parser = new StreamParser(); const segs = []; const t = Date.now();
const r = await brain.ask({ text, images: ['data:image/png;base64,' + png.toString('base64')], onDelta: d => segs.push(...parser.push(d)) });
segs.push(...parser.end());
console.log(`\nRAW (${Date.now() - t}ms): ${r.text}`);
for (const s of segs) console.log('  seg:', JSON.stringify(s));
const pass = /1043|replace bearing/i.test(r.text || '');
console.log(pass ? '\nink-probe PASS: the answer is about the inked row' : '\nink-probe FAIL: the answer does not mention 1043 or Replace bearing');
brain.stop(); process.exit(pass ? 0 : 1);
