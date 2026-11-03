// Real end-to-end Codex latency check on a synthetic screenshot (uses your ChatGPT allowance).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('../src/prompt.js');

const model = process.argv[2] || 'gpt-6-luna';
const img = 'data:image/png;base64,' + readFileSync(new URL('../test/fixtures/synthetic-screen.png', import.meta.url)).toString('base64');
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, model, log: m => console.log('[codex]', m) });
let t = Date.now();
await brain.start();
console.log('boot ms', Date.now() - t);
await brain.standby; // let the standby thread finish like it would while the user is talking
for (const q of ['What is this app showing me?', 'Where would I click to see work order details?']) {
  const parser = new StreamParser();
  t = Date.now(); let firstSeg = null;
  const text = buildUserText(q, [], [{ width: 1280, height: 800, hasCursor: true, cursorX: 600, cursorY: 400 }]);
  const r = await brain.ask({ text, images: [img], onDelta: d => {
    for (const s of parser.push(d)) { if (!firstSeg) firstSeg = Date.now() - t; console.log(`  +${Date.now() - t}ms seg:`, JSON.stringify(s)); }
  } });
  for (const s of parser.end()) console.log(`  +${Date.now() - t}ms seg:`, JSON.stringify(s));
  console.log(`Q: ${q}\n  firstDelta=${r.firstDeltaMs}ms firstSentence=${firstSeg}ms total=${r.totalMs}ms status=${r.status}`);
  await new Promise(r => setTimeout(r, 2500));
}
brain.stop();
process.exit(0);
