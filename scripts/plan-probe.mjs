// Real Codex check of Ask once per task (2 calls on your ChatGPT allowance): the synthetic screenshot plus
// "set the filter to Open for me", first as a MODE: act-plan · ACCESS: plan turn, then as a plain
// MODE: answer · ACCESS: plan turn (what the user saying it starts), must each come back with one [PLAN] of
// 1-10 steps and no action tag (nothing may run before the plan is approved).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('../src/prompt.js');
const { planGoalText } = require('../src/actions.js');
const { modeFor } = require('../src/modes.js');

const png = readFileSync(new URL('../test/fixtures/synthetic-screen.png', import.meta.url));
const shot = { width: 1000, height: 650, hasCursor: true, cursorX: 640, cursorY: 300 };
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
const img = 'data:image/png;base64,' + png.toString('base64');
async function check(name, text) {
  console.log(`\n--- ${name}\n${text}`);
  const parser = new StreamParser(); const t = Date.now();
  const r = await brain.ask({ text, images: [img], onDelta: d => parser.push(d) });
  parser.end();
  const raw = r.text || parser.full;
  console.log(`\nRAW (${Date.now() - t}ms): ${raw}`);
  const plans = parser.teach.filter(x => x.kind === 'plan'), plan = plans[0];
  const actionTags = raw.match(/\[(CLICK|DOUBLECLICK|RIGHTCLICK|TYPE|KEY|SCROLL|DRAG|TASK)\s*!?\s*:/gi) || [];
  const pass = /\[PLAN/i.test(raw) && plans.length === 1 && plan.steps.length >= 1 && plan.steps.length <= 10 && !parser.action && !actionTags.length;
  console.log(plan ? `plan: ${plan.title}\n${plan.steps.map((s, i) => `  ${i + 1}. ${s}`).join('\n')}` : 'plan: none');
  console.log(`${name}: ${pass ? `PASS, one PLAN with ${plan.steps.length} steps and no action tag` : `FAIL, ${plans.length} plans, ${plan?.steps.length ?? 0} steps, action tags: ${actionTags.length}, action: ${parser.action?.kind ?? 'none'}`}`);
  return pass;
}
const a = await check('act-plan', buildUserText(planGoalText('set the filter to Open for me'), [], [shot], 'act-plan', null, { access: 'plan' }));
const b = await check('answer at plan', buildUserText('set the filter to Open for me', [], [shot], 'answer', null, { access: 'plan', style: modeFor('buddy').styleLine }));
const pass = a && b;
console.log(pass ? '\nplan-probe PASS' : '\nplan-probe FAIL');
brain.stop(); process.exit(pass ? 0 : 1);
