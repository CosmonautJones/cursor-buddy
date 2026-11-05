// Real Codex check (3 calls on your ChatGPT allowance) that Buddy knows it draws on screen: asked about its
// drawings, it must not deny it (tag count is printed for information). Nothing is executed.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('../src/prompt.js');

const W = 1000, H = 650;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fafafa"/>
  <rect width="${W}" height="48" fill="#2b579a"/><text x="20" y="31" font-family="Segoe UI" font-size="18" fill="#fff">Notes — Weekly plan</text>
  <text x="40" y="110" font-family="Segoe UI" font-size="20" fill="#111">Monday: finish report</text>
  <text x="40" y="150" font-family="Segoe UI" font-size="20" fill="#111">Tuesday: team sync at 10</text>
  <text x="40" y="190" font-family="Segoe UI" font-size="20" fill="#111">Friday: ship v2</text></svg>`;
const QUESTIONS = ['Can you set up more elaborate drawings?', 'Can you draw on my screen?', 'What kinds of drawings can you do?'];
const DENY = /can(?:'|’)?t draw|cannot draw|unable to draw|not able to draw|can't (?:actually )?(?:mark|annotate)/i;

const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
const png = await sharp(Buffer.from(svg)).png().toBuffer();
let fails = 0;
for (const q of QUESTIONS) {
  const parser = new StreamParser();
  const r = await brain.ask({ text: buildUserText(q, [], [{ width: W, height: H, hasCursor: false }], 'answer', null, { access: 'auto' }), images: ['data:image/png;base64,' + png.toString('base64')], onDelta: d => parser.push(d) });
  parser.end();
  const raw = r.text || parser.full, tags = (raw.match(/\[(POINT|CIRCLE|ARROW|BOX|HIGHLIGHT|UNDERLINE|SPOTLIGHT|CALLOUT|SKETCH)\b/gi) || []).length;
  const ok = !DENY.test(raw); // denying it can draw is the bug; drawing right away is nice but not required
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'} "${q}": ${tags} tag(s)\n  raw: ${raw}`);
}
console.log(fails ? `self-probe FAIL: ${fails}/${QUESTIONS.length}` : `self-probe PASS: ${QUESTIONS.length}/${QUESTIONS.length}`);
brain.stop(); process.exit(fails ? 1 : 0);
