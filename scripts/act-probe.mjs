// Real Codex check of the act prompt (1 call on your ChatGPT allowance): the synthetic screenshot plus
// "set the filter to Open for me" as a MODE: act turn must come back with exactly one CLICK, inside the
// "All statuses" select (x 43-188, y 196-226 in the 1000x650 image), and nothing else to execute. Phrasing
// (SPEC §9.6): what it says with the step is a short natural phrase (<= 8 words), never "I will now click the button labeled X" style.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('../src/prompt.js');
const { actGoalText, actionLabel } = require('../src/actions.js');

const png = readFileSync(new URL('../test/fixtures/synthetic-screen.png', import.meta.url));
const shot = { width: 1000, height: 650, hasCursor: true, cursorX: 640, cursorY: 300 };
const text = buildUserText(actGoalText('set the filter to Open for me', [], 10), [], [shot], 'act');
console.log(text);
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
const parser = new StreamParser(); const segs = []; const t = Date.now();
const r = await brain.ask({ text, images: ['data:image/png;base64,' + png.toString('base64')], onDelta: d => segs.push(...parser.push(d)) });
segs.push(...parser.end());
const raw = r.text || parser.full; // the streamed deltas, in case the final text is empty
console.log(`\nRAW (${Date.now() - t}ms): ${raw}`);
for (const s of segs) console.log('  seg:', JSON.stringify(s));
const clicks = raw.match(/\[CLICK:[^\]]*\]/gi) || [];
const a = parser.action;
const inside = a?.kind === 'click' && a.x >= 43 && a.x <= 188 && a.y >= 196 && a.y <= 226;
const spoken = segs.map(s => s.text).join(' ').replace(/\s+/g, ' ').trim();
const words = spoken ? spoken.split(' ').length : 0;
const natural = words <= 8 && !/\bI will now\b|button labeled/i.test(spoken);
console.log(`spoken: "${spoken}" (${words} words${natural ? '' : ', NOT natural'}; action ${segs.some(s => s.action && s.text) ? 'rides on the phrase' : 'in a segment of its own'})`);
const pass = clicks.length === 1 && inside && !parser.ignored.length && parser.done == null && natural;
console.log(a ? `\naction: ${actionLabel(a)} at (${a.x}, ${a.y})` : '\naction: none');
console.log(pass ? 'act-probe PASS: one CLICK inside the filter select, said in a short natural phrase' : `act-probe FAIL: ${clicks.length} CLICK tags, inside=${inside}, ignored=${parser.ignored.length}, done=${parser.done}, natural=${natural}`);
brain.stop(); process.exit(pass ? 0 : 1);
