// Real Codex check that the model emits drawing tags (uses your ChatGPT allowance).
// Asserts that "show me" marks BOTH unfinished rows of the fixture (WO-1042 at y~330, WO-1043 at y~390)
// and that the flow question draws a sketch.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('../src/prompt.js');
const img = 'data:image/png;base64,' + readFileSync(new URL('../test/fixtures/synthetic-screen.png', import.meta.url)).toString('base64');
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
const covers = (v, y) => ('y' in v ? Math.abs(v.y - y) <= ('r' in v ? Math.max(v.r, 20) : 20) : Math.min(v.y1, v.y2) - 10 <= y && Math.max(v.y1, v.y2) + 10 >= y);
const checks = {};
for (const q of ['Which work orders are not finished yet? Show me.', 'Explain how a work order moves through these statuses, draw it for me.']) {
  const parser = new StreamParser(); const segs = []; const t = Date.now();
  const r = await brain.ask({ text: buildUserText(q, [], [{ width: 1000, height: 650, hasCursor: true, cursorX: 500, cursorY: 300 }]), images: [img], onDelta: d => segs.push(...parser.push(d)) });
  segs.push(...parser.end());
  console.log(`\nQ: ${q} (${Date.now() - t}ms)\nRAW: ${r.text}`);
  for (const s of segs) console.log('  seg:', JSON.stringify(s));
  const visuals = segs.flatMap(s => [s.point, ...s.marks]).filter(Boolean);
  if (q.includes('Show me')) Object.assign(checks, { 'WO-1042 marked': visuals.some(v => covers(v, 330)), 'WO-1043 marked': visuals.some(v => covers(v, 390)) });
  else checks['sketch drawn'] = visuals.some(v => v.kind === 'sketch');
  checks[`no tag spoken (${q.slice(0, 12)})`] = !segs.some(s => /\b(POINT|CIRCLE|BOX|HIGHLIGHT|SKETCH|ARROW|UNDERLINE|CALLOUT|SPOTLIGHT)\b/.test(s.text));
}
brain.stop();
console.log('\n' + JSON.stringify(checks, null, 2));
const pass = Object.values(checks).every(Boolean);
console.log(pass ? 'draw-probe PASS' : 'draw-probe FAIL');
process.exit(pass ? 0 : 1);
