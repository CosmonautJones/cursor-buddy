// Real Codex check of the teach prompts (3 calls on your ChatGPT allowance):
// 1. teach-plan on the synthetic screen with "teach me how to show only open work orders": a [PLAN] with
//    2-8 steps, [STEP:1/...], and a POINT, CIRCLE or BOX on the status select (x 43-188, y 196-226, +-20 px).
// 2. teach-check of the "choose Open" step on that same unchanged screen: CHECK fail or unsure.
// 3. teach-check of the same step on fixture B (rendered here: the select shows Open, only WO-1042 left): CHECK pass.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser, parseTag } = require('../src/prompt.js');
const { teachIntent } = require('../src/teach.js');

const root = fileURLToPath(new URL('..', import.meta.url));
const r = spawnSync(require('electron'), ['scripts/teach-probe/render.js'], { cwd: root, encoding: 'utf8', timeout: 60_000 });
if (r.status !== 0) { console.log('render failed', r.stdout, r.stderr); process.exit(1); }
console.log(r.stdout.trim());
const imgA = 'data:image/png;base64,' + readFileSync(new URL('../test/fixtures/synthetic-screen.png', import.meta.url)).toString('base64');
const imgB = 'data:image/png;base64,' + readFileSync(new URL('../test-results/teach-probe/fixture-b.png', import.meta.url)).toString('base64');
const shot = { width: 1000, height: 650, hasCursor: true, cursorX: 640, cursorY: 300 };

const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
async function ask(label, text, img) {
  const parser = new StreamParser(), t = Date.now();
  const res = await brain.ask({ text, images: [img], onDelta: d => parser.push(d) });
  parser.end();
  const raw = res.text || parser.full;
  console.log(`\n--- ${label} (${Date.now() - t}ms)\n${text}\nRAW: ${raw}`);
  return { raw, parser, tags: (raw.match(/\[[A-Z]+:(?:\\\]|[^\]])*\]/g) || []).map(parseTag).filter(Boolean) };
}
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` (${detail})` : ''}`); };

const said = 'teach me how to show only open work orders', goal = teachIntent(said);
const plan = await ask('teach-plan, fixture A', buildUserText(said, [], [shot], 'teach-plan', { goal, steps: [], step: 0 }), imgA);
const p = plan.parser.teach.find(t => t.kind === 'plan');
check('one [PLAN] with 2-8 steps', !!p && p.steps.length >= 2 && p.steps.length <= 8, p ? p.steps.join(' | ') : 'none');
check('[STEP:1/ present', /\[STEP:\s*1\s*\//.test(plan.raw));
const inSelect = (x, y) => x >= 23 && x <= 208 && y >= 176 && y <= 246;
const aimed = plan.tags.filter(t => (t.kind === 'point' || t.kind === 'circle') ? inSelect(t.x, t.y) : t.kind === 'box' && inSelect((t.x1 + t.x2) / 2, (t.y1 + t.y2) / 2));
check('POINT/CIRCLE/BOX on the status select', aimed.length > 0, plan.tags.filter(t => 'x' in t || 'x1' in t).map(t => `${t.kind}@${t.x ?? t.x1},${t.y ?? t.y1}`).join(' '));

const steps = p?.steps || ['Open the status filter', 'Choose Open', 'Check the list'];
let idx = steps.findIndex(s => /\b(choose|select|pick|set|click)\b.*\bopen\b/i.test(s) && !/\bopen the\b/i.test(s));
if (idx < 0) idx = steps.length - 1;
const lesson = { goal, steps, step: idx };
console.log(`\nchecking step ${idx + 1}: ${steps[idx]}`);
const a = await ask('teach-check, fixture A (not done)', buildUserText('done', [], [shot], 'teach-check', lesson), imgA);
const va = a.parser.teach.find(t => t.kind === 'check');
check('fixture A: CHECK fail or unsure', !!va && va.result !== 'pass', va ? `${va.result}${va.hint ? `: ${va.hint}` : ''}` : 'no CHECK');
const b = await ask('teach-check, fixture B (done)', buildUserText('done', [], [shot], 'teach-check', lesson), imgB);
const vb = b.parser.teach.find(t => t.kind === 'check');
check('fixture B: CHECK pass', vb?.result === 'pass', vb ? vb.result : 'no CHECK');

const pass = results.every(Boolean);
console.log(pass ? '\nteach-probe PASS' : '\nteach-probe FAIL');
brain.stop(); process.exit(pass ? 0 : 1);
