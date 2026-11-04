// Pointing-accuracy regression check against real Codex (uses your ChatGPT allowance, one call per run).
// First render the fixture: node_modules\electron\dist\electron.exe scripts/point-probe/render.js
// Then: node scripts/point-probe.mjs [runs=1, max 2]. Parses the RAW answer for POINT tags (not StreamParser segments).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, parseTag } = require('../src/prompt.js');
const dir = new URL('../test-results/point-probe/', import.meta.url);
const { size, targets } = JSON.parse(readFileSync(new URL('targets.json', dir)));
const img = 'data:image/jpeg;base64,' + readFileSync(new URL('screen.jpg', dir)).toString('base64');
const names = Object.keys(targets);
const runs = Math.min(2, Number(process.argv[2]) || 1);
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
let worst = names.length;
for (let run = 1; run <= runs; run++) {
  const q = `Point at each of these, in this order, one POINT tag each with a short label, no other talk: ${names.join('; ')}.`;
  const r = await brain.ask({ text: buildUserText(q, [], [{ width: size.width, height: size.height, hasCursor: false }]), images: [img], onDelta: () => {} });
  const pts = (r.text.match(/\[POINT:[^\]]*\]/gi) || []).map(parseTag);
  let hits = 0;
  const errs = names.map((n, i) => {
    const p = pts[i], [x1, y1, x2, y2] = targets[n];
    if (!p) return 999;
    if (p.x >= x1 - 2 && p.x <= x2 + 2 && p.y >= y1 - 2 && p.y <= y2 + 2) hits++;
    else console.log(`  miss: ${n} -> (${p.x}, ${p.y}), box ${[x1, y1, x2, y2].map(Math.round).join(',')}`);
    return Math.round(Math.hypot(p.x - (x1 + x2) / 2, p.y - (y1 + y2) / 2));
  }).sort((a, b) => a - b);
  worst = Math.min(worst, hits);
  console.log(`run ${run}: points=${pts.length}/${names.length} hits=${hits}/${names.length} medianErr=${errs[Math.floor(errs.length / 2)]}px maxErr=${errs.at(-1)}px (${r.totalMs}ms)`);
}
brain.stop();
console.log(worst >= 11 ? 'PASS (>= 11/12 hits every run)' : 'FAIL (< 11/12 hits in a run)');
process.exit(worst >= 11 ? 0 : 1);
