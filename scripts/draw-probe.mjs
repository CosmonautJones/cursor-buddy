// Real Codex check that the model emits drawing tags (uses your ChatGPT allowance).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('../src/prompt.js');
const img = 'data:image/png;base64,' + readFileSync(new URL('../test/fixtures/synthetic-screen.png', import.meta.url)).toString('base64');
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
for (const q of ['Which work orders are not finished yet? Show me.', 'Explain how a work order moves through these statuses, draw it for me.']) {
  const parser = new StreamParser(); const segs = []; const t = Date.now();
  const r = await brain.ask({ text: buildUserText(q, [], [{ width: 1000, height: 650, hasCursor: true, cursorX: 500, cursorY: 300 }]), images: [img], onDelta: d => segs.push(...parser.push(d)) });
  segs.push(...parser.end());
  console.log(`\nQ: ${q} (${Date.now() - t}ms)\nRAW: ${r.text}`);
  for (const s of segs) console.log('  seg:', JSON.stringify(s));
}
brain.stop(); process.exit(0);
