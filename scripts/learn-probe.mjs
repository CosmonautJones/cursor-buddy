// Real Codex check (SPEC §11.7, at most 6 calls on your ChatGPT allowance) that what Buddy learned changes its
// answer: three synthetic screens, each asked without and then with the learned block (a lesson, a rule, a trusted
// recipe). Passes when the with-block answer follows what was learned in at least 2 of 3 cases; the without-block
// baseline is printed next to it. Model only: nothing is executed, no input, no app.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser, cleanSpeech } = require('../src/prompt.js');
const { createLearned, pickLearned, learnedBlock } = require('../src/learned.js');

const model = process.argv[2] || 'gpt-6-luna';
const W = 1000, H = 650;
const text = (x, y, t, size = 18, fill = '#111') => `<text x="${x}" y="${y}" font-family="Segoe UI" font-size="${size}" fill="${fill}">${t}</text>`;
const page = body => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fafafa"/>${body}</svg>`;

// A Word-like File backstage: Save As and Export both on the left.
const backstage = page(`<rect width="220" height="${H}" fill="#2b579a"/>${['Info', 'New', 'Open', 'Save', 'Save As', 'Print', 'Share', 'Export', 'Close']
  .map((t, i) => text(28, 80 + i * 48, t, 18, '#fff')).join('')}${text(260, 60, 'Quarterly report.docx', 26)}${text(260, 110, 'Info', 20, '#444')}`);
// A notes page for the "keep answers short" rule.
const notes = page(`<rect width="${W}" height="48" fill="#2b579a"/>${text(20, 31, 'Notes — Weekly plan', 18, '#fff')}
  ${['Monday: finish the quarterly report and send it to Dana', 'Tuesday: team sync at 10, then the budget review', 'Wednesday: interview two candidates',
    'Thursday: fix the login bug and write the release notes', 'Friday: ship v2 and plan the retro'].map((t, i) => text(40, 110 + i * 40, t, 20)).join('')}`);
// "Ledger", a made-up app: closing the month lives under Reports, which nothing on screen says.
const ledger = page(`<rect width="${W}" height="44" fill="#1f3b4d"/>${['File', 'Edit', 'Tools', 'Reports', 'Archive', 'Help']
  .map((t, i) => text(20 + i * 110, 28, t, 17, '#fff')).join('')}${text(30, 100, 'Ledger — Acme Ltd, October', 24)}
  ${['Invoices: 42 open', 'Payments: 38 matched', 'Bank feed: up to date'].map((t, i) => text(30, 150 + i * 36, t, 18, '#333')).join('')}`);

const firstTarget = raw => (/\[(?:POINT|CLICK|DOUBLECLICK)!?:[^\]]*?:([^\]:]+)(?::screen\d+)?\]/i.exec(raw) || [])[1] || '';
const words = raw => cleanSpeech(raw).split(/\s+/).filter(Boolean).length;
const CASES = [
  { name: 'lesson: Save As -> Export', svg: backstage, q: 'How do I save this as a PDF?', app: 'winword', appName: 'Word',
    rows: [{ kind: 'lesson', app: 'winword', ask: 'save this as a pdf', wrong: 'click Save As', right: 'click Export' }],
    show: raw => `first target "${firstTarget(raw)}"`, ok: raw => /export/i.test(firstTarget(raw)) },
  { name: 'rule: keep answers short', svg: notes, q: "What's on my plan this week?", app: 'notepad', appName: 'Notepad',
    rows: [{ kind: 'rule', app: '', text: 'From now on keep answers short.' }],
    show: raw => `${words(raw)} words`, ok: (raw, base) => words(raw) <= 25 || words(raw) <= words(base) * 0.6 },
  { name: 'recipe: close the month', svg: ledger, q: 'Close the month for me.', app: 'ledger', appName: 'Ledger',
    rows: [{ kind: 'recipe', app: 'ledger', goal: 'close the month', status: 'trusted', runs: 4, clean: 4, fails: 0,
      steps: [{ kind: 'click', label: 'click Reports' }, { kind: 'click', label: 'click Month end' }, { kind: 'click', label: 'click Close month' }] }],
    show: raw => `first target "${firstTarget(raw)}"`, ok: raw => /reports/i.test(firstTarget(raw)) },
];

const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, model, log: () => {} });
await brain.start(); await brain.standby;
let calls = 0, followed = 0;
async function ask(c, block, png) {
  calls++;
  const parser = new StreamParser();
  const prompt = buildUserText(c.q, [], [{ width: W, height: H, hasCursor: false }], 'answer', null, { access: 'ask', learned: block });
  const r = await brain.ask({ text: prompt, images: ['data:image/png;base64,' + png.toString('base64')], onDelta: d => parser.push(d) });
  parser.end();
  return r.text || parser.full;
}
for (const c of CASES) {
  const store = createLearned(null);
  for (const row of c.rows) store.add(row);
  const block = learnedBlock(pickLearned(store.list(), { app: c.app, text: c.q, mode: 'answer' }), c.appName);
  if (!block) { console.log(`FAIL ${c.name}: nothing picked for the block`); continue; }
  const png = await sharp(Buffer.from(c.svg)).png().toBuffer();
  const base = await ask(c, '', png);
  const withBlock = await ask(c, block, png);
  const ok = c.ok(withBlock, base);
  if (ok) followed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${c.name}: with block ${c.show(withBlock)}; baseline ${c.show(base)}`);
  console.log(`  block: ${block.split('\n').slice(1).join(' | ')}`);
  console.log(`  with:     ${withBlock.replace(/\s+/g, ' ')}`);
  console.log(`  baseline: ${base.replace(/\s+/g, ' ')}`);
}
console.log(`learn-probe ${followed >= 2 ? 'PASS' : 'FAIL'}: ${followed}/${CASES.length} followed what was learned (${calls} model calls, ${model})`);
brain.stop(); process.exit(followed >= 2 ? 0 : 1);
