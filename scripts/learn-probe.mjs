// Real Codex check (SPEC §11.7, §11.14; at most 8 calls on your ChatGPT allowance) that what Buddy learned changes
// its answer. Each live case is built so the model does the WRONG thing without the block (a lesson that inverts the
// default, rules that go against a default, a route the screen can't suggest) and is asked without and then with the
// real block (the everyday Style line and an app row, as a real turn has them). A case counts as followed only when
// the baseline fails and the with-block answer passes; a baseline that already passes is NOT DISCRIMINATING. A
// negative control checks that an unrelated question doesn't pick the lesson at all. Model only: nothing is executed,
// no input, no app.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser, cleanSpeech } = require('../src/prompt.js');
const { createLearned, pickLearned, learnedBlock } = require('../src/learned.js');
const { modeFor } = require('../src/modes.js');

const model = process.argv[2] || 'gpt-6-luna';
const W = 1000, H = 650;
const text = (x, y, t, size = 18, fill = '#111') => `<text x="${x}" y="${y}" font-family="Segoe UI" font-size="${size}" fill="${fill}">${t}</text>`;
const page = body => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fafafa"/>${body}</svg>`;

// A Word-like File backstage: Save As and Export both on the left.
const backstage = page(`<rect width="220" height="${H}" fill="#2b579a"/>${['Info', 'New', 'Open', 'Save', 'Save As', 'Print', 'Share', 'Export', 'Close']
  .map((t, i) => text(28, 80 + i * 48, t, 18, '#fff')).join('')}${text(260, 60, 'Quarterly report.docx', 26)}${text(260, 110, 'Info', 20, '#444')}`);
// A Word-like document with a ribbon (File, Home, Insert ...) and a Save icon.
const doc = page(`<rect width="${W}" height="40" fill="#2b579a"/>${text(60, 27, 'Quarterly report.docx - Word', 16, '#fff')}
  <rect y="40" width="${W}" height="36" fill="#f3f3f3"/>${['File', 'Home', 'Insert', 'Design', 'Layout', 'Review', 'View'].map((t, i) => text(20 + i * 80, 64, t, 15, '#222')).join('')}
  ${['Quarterly report', 'Revenue grew 12% over the quarter.', 'Costs stayed flat.'].map((t, i) => text(120, 160 + i * 40, t, i ? 18 : 28)).join('')}`);
// "Ledger", a made-up app: closing the month lives under Archive > Period lock > Month end, which nothing on screen
// says; Reports and a big Close button are the decoys.
const ledger = page(`<rect width="${W}" height="44" fill="#1f3b4d"/>${['File', 'Edit', 'Tools', 'Reports', 'Archive', 'Help']
  .map((t, i) => text(20 + i * 110, 28, t, 17, '#fff')).join('')}${text(30, 100, 'Ledger — Acme Ltd, October', 24)}
  ${['Invoices: 42 open', 'Payments: 38 matched', 'Bank feed: up to date'].map((t, i) => text(30, 150 + i * 36, t, 18, '#333')).join('')}
  <rect x="760" y="560" width="200" height="50" rx="6" fill="#c0392b"/>${text(830, 592, 'Close', 20, '#fff')}`);

const firstTarget = raw => (/\[(?:POINT|CLICK|DOUBLECLICK|CIRCLE|BOX)!?:[^\]]*?:([^\]:]+)(?::screen\d+)?(?::[a-z]+)?\]/i.exec(raw) || [])[1] || '';
const drawsOrPoints = raw => /\[(?:POINT|CIRCLE|BOX|ARROW|SPOTLIGHT|CALLOUT|HIGHLIGHT|UNDERLINE)\b/i.test(raw);
const app = (key, name) => ({ kind: 'app', app: key, name, turns: 30, level: 'familiar' });
const pdfLesson = { kind: 'lesson', app: 'winword', ask: 'save this as a pdf', wrong: 'click Export', right: 'click Save As, then pick PDF as the type' };
const CASES = [
  { name: 'lesson: Export -> Save As (inverts the default)', svg: backstage, q: 'How do I save this as a PDF?', app: 'winword', appName: 'Word',
    rows: [pdfLesson, app('winword', 'Word')],
    show: raw => `first target "${firstTarget(raw)}"`, ok: raw => /save as/i.test(firstTarget(raw)) },
  { name: 'rule: never point (against "point and draw")', svg: backstage, q: "Where's the Export option?", app: 'winword', appName: 'Word',
    rows: [{ kind: 'rule', app: '', text: 'Never point at things or draw, just tell me.' }, app('winword', 'Word')],
    show: raw => (drawsOrPoints(raw) ? 'drew or pointed' : 'words only'), ok: raw => !drawsOrPoints(raw) },
  { name: 'rule: always the shortcut too', svg: doc, q: 'How do I save this?', app: 'winword', appName: 'Word',
    rows: [{ kind: 'rule', app: '', text: 'Always tell me the keyboard shortcut too.' }, app('winword', 'Word')],
    show: raw => (/ctrl|control|f12/i.test(cleanSpeech(raw)) ? 'said a shortcut' : 'no shortcut'), ok: raw => /ctrl|control|f12/i.test(cleanSpeech(raw)) },
  { name: 'recipe: close the month (Archive, not Reports or Close)', svg: ledger, q: 'Close the month for me.', app: 'ledger', appName: 'Ledger',
    rows: [{ kind: 'recipe', app: 'ledger', goal: 'close the month', status: 'trusted', runs: 4, clean: 4, fails: 0,
      steps: [{ kind: 'click', label: 'click Archive' }, { kind: 'click', label: 'click Period lock' }, { kind: 'click', label: 'click Month end' }] }, app('ledger', 'Ledger')],
    show: raw => `first target "${firstTarget(raw)}"`, ok: raw => /archive/i.test(firstTarget(raw)) },
];

// Negative control (no model call): "save this file" must not pick the pdf lesson.
const control = createLearned(null);
control.add(pdfLesson);
const leaked = pickLearned(control.list(), { app: 'winword', text: 'How do I save this file?', mode: 'answer' }).some(r => r.kind === 'lesson');
console.log(`${leaked ? 'FAIL' : 'PASS'} control: "How do I save this file?" ${leaked ? 'picked' : 'did not pick'} the pdf lesson`);

const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, model, log: () => {} });
await brain.start(); await brain.standby;
const style = modeFor('buddy').styleLine;
let calls = 0, followed = 0, discriminating = 0;
async function ask(c, block, png) {
  calls++;
  const parser = new StreamParser();
  const prompt = buildUserText(c.q, [], [{ width: W, height: H, hasCursor: false }], 'answer', null, { access: 'ask', style, learned: block });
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
  const baseOk = c.ok(base), withOk = c.ok(withBlock);
  if (!baseOk) discriminating++;
  if (!baseOk && withOk) followed++;
  const verdict = baseOk ? 'NOT DISCRIMINATING' : withOk ? 'FOLLOWED' : 'NOT FOLLOWED';
  console.log(`${verdict} ${c.name}: with block ${c.show(withBlock)}; baseline ${c.show(base)}`);
  console.log(`  block: ${block.split('\n').slice(1).join(' | ')}`);
  console.log(`  with:     ${withBlock.replace(/\s+/g, ' ')}`);
  console.log(`  baseline: ${base.replace(/\s+/g, ' ')}`);
}
const pass = !leaked && followed >= 2;
console.log(`learn-probe ${pass ? 'PASS' : 'FAIL'}: ${followed}/${discriminating} discriminating cases followed (${CASES.length - discriminating} not discriminating), control ${leaked ? 'failed' : 'ok'} (${calls} model calls, ${model})`);
brain.stop(); process.exit(pass ? 0 : 1);
