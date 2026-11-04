// Generates the app icon (desktop, Start menu, taskbar pin, exe): a dark rounded tile with the buddy's
// white-outlined pointer and a blue face bubble, in the cursor-set look.
// `node scripts/make-app-icon.js` writes assets/app-icon.svg, assets/app-icon.png (256) and assets/app-icon.ico
// (16-256, PNG-compressed entries). The tray keeps its own small icons (scripts/make-icon.js).
const fs = require('node:fs'), path = require('node:path'), sharp = require('sharp');
const assets = path.join(__dirname, '..', 'assets');

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2b2f38"/><stop offset="1" stop-color="#15171c"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.7" cy="0.72" r="0.55">
      <stop offset="0" stop-color="#3a8dff" stop-opacity="0.45"/><stop offset="1" stop-color="#3a8dff" stop-opacity="0"/>
    </radialGradient>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#000" flood-opacity="0.55"/>
    </filter>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="56" fill="url(#tile)"/>
  <rect x="8" y="8" width="240" height="240" rx="56" fill="url(#glow)"/>
  <rect x="9.5" y="9.5" width="237" height="237" rx="54.5" fill="none" stroke="#ffffff" stroke-opacity="0.10" stroke-width="3"/>
  <g filter="url(#drop)">
    <path d="M62 44 L62 186 L162 134 Z" fill="#1f1f1f" stroke="#f9f9f9" stroke-width="16" stroke-linejoin="round"/>
  </g>
  <g filter="url(#drop)">
    <rect x="128" y="146" width="100" height="66" rx="33" fill="#3a8dff" stroke="#f9f9f9" stroke-width="8"/>
    <circle cx="160" cy="172" r="8" fill="#ffffff"/>
    <circle cx="196" cy="172" r="8" fill="#ffffff"/>
    <path d="M164 188 Q178 200 192 188" fill="none" stroke="#ffffff" stroke-width="7" stroke-linecap="round"/>
  </g>
</svg>`;

(async () => {
  fs.writeFileSync(path.join(assets, 'app-icon.svg'), SVG);
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = await Promise.all(sizes.map(s => sharp(Buffer.from(SVG), { density: 72 * s / 256 * 4 }).resize(s, s).png().toBuffer()));
  fs.writeFileSync(path.join(assets, 'app-icon.png'), pngs[sizes.length - 1]);
  // ICO: header, one 16-byte directory entry per size, then the PNG payloads.
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let offset = 6 + 16 * sizes.length;
  const dir = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s; e[1] = s >= 256 ? 0 : s; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(pngs[i].length, 8); e.writeUInt32LE(offset, 12); offset += pngs[i].length;
    return e;
  });
  fs.writeFileSync(path.join(assets, 'app-icon.ico'), Buffer.concat([head, ...dir, ...pngs]));
  console.log('wrote app-icon.svg, app-icon.png, app-icon.ico');
})();
