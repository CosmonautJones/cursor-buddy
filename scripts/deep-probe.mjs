// Real Codex check of Think deeper (SPEC §9.3), at most 8 calls on your ChatGPT allowance. Nothing is executed:
// each case is a synthetic screenshot plus a question as a MODE: answer · DEEP: on turn on the talk brain. Easy
// questions must be answered right away; hard ones must get one short bridge sentence and [DEEP]. Then the first
// two hard cases that escalated go to the thinker (ESCALATED: yes), which must answer without [DEEP].
// Prints first-delta and total ms per case and model. PASS: >= 5/6 routings right and no thinker [DEEP].
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('../src/prompt.js');
const { pick } = require('../src/brains.js');

const W = 1200, H = 760;
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const lines = (list, x, y, { size = 16, font = 'Cascadia Mono, Consolas', color = '#1f1f1f', gap = 22 } = {}) =>
  list.map((l, i) => `<text x="${x}" y="${y + i * gap}" font-family="${font}" font-size="${size}" fill="${color}">${esc(l)}</text>`).join('');
const windowSvg = (title, body) => `<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="#f3f3f3"/><rect width="${W}" height="36" fill="#e6e6e6"/>
  <text x="16" y="24" font-family="Segoe UI" font-size="15" fill="#222">${esc(title)}</text>
  <text x="${W - 110}" y="24" font-family="Segoe UI" font-size="15" fill="#444">—   ☐   ✕</text>${body}</svg>`;

const editor = windowSvg('notes.txt - Notepad', `
  <rect x="0" y="36" width="${W}" height="34" fill="#fafafa"/>
  ${['File', 'Edit', 'Format', 'View', 'Help'].map((m, i) => `<text x="${16 + i * 70}" y="58" font-family="Segoe UI" font-size="15">${m}</text>`).join('')}
  <rect x="980" y="40" width="90" height="26" rx="4" fill="#2b579a"/><text x="1006" y="58" font-family="Segoe UI" font-size="15" fill="#fff">Save</text>
  <rect x="20" y="84" width="1160" height="650" fill="#fff" stroke="#ccc"/>
  ${lines(['Groceries: milk, eggs, bread', 'Call the dentist on Friday'], 36, 116, { font: 'Segoe UI' })}`);
const report = windowSvg('Quarterly Report Q3 2026 - Word', `
  <rect x="120" y="70" width="960" height="660" fill="#fff" stroke="#ccc"/>
  ${lines(['Quarterly Report', '', 'Revenue grew 4% over Q2.'], 160, 130, { font: 'Segoe UI', size: 20, gap: 30 })}`);
const calculator = windowSvg('Calculator', `
  <rect x="380" y="60" width="440" height="680" rx="8" fill="#202020"/>
  <text x="790" y="130" text-anchor="end" font-family="Segoe UI" font-size="26" fill="#aaa">2 + 2 =</text>
  <text x="790" y="200" text-anchor="end" font-family="Segoe UI" font-size="56" fill="#fff">4</text>
  ${['7 8 9 ×', '4 5 6 −', '1 2 3 +', '± 0 . ='].map((r, i) => r.split(' ').map((k, j) => `<rect x="${400 + j * 102}" y="${260 + i * 110}" width="94" height="98" rx="6" fill="#3a3a3a"/><text x="${447 + j * 102}" y="${320 + i * 110}" text-anchor="middle" font-family="Segoe UI" font-size="28" fill="#fff">${k}</text>`).join('')).join('')}`);
const code = windowSvg('walk.py - Visual Studio Code', `
  <rect x="0" y="36" width="${W}" height="${H - 36}" fill="#1e1e1e"/>
  ${lines([
    'def walk(n, memo={}):',
    '    if n in memo:',
    '        return memo[n]',
    '    if n < 2:',
    '        return n',
    '    if n % 2 == 0:',
    '        r = walk(n // 2) + walk(n // 2 - 1) * 2',
    '    else:',
    '        r = walk((n + 1) // 2) ** 2 + walk((n - 1) // 2) ** 2',
    '    memo[n] = r',
    '    return r',
    '',
    'print([walk(i) for i in range(12)])',
  ], 60, 90, { color: '#d4d4d4', size: 18, gap: 28 })}`);
const pricing = windowSvg('Compare plans - Edge', `
  <rect x="40" y="60" width="1120" height="680" fill="#fff" stroke="#ccc"/>
  ${lines(['Plan comparison (billed per seat; storage add-ons per TB per month)'], 60, 96, { font: 'Segoe UI', size: 18 })}
  ${[['', 'Team', 'Business'], ['Price per seat / month (annual)', '$14', '$22'], ['Price per seat / month (monthly)', '$17', '$26'],
    ['Included storage', '1 TB pooled', '2 TB + 50 GB per seat'], ['Extra storage', '$9 per TB / month', '$6 per TB / month'],
    ['SSO (SAML)', 'add-on $3 per seat / month', 'included'], ['Minimum seats', '3', '10'], ['Audit log retention', '30 days', '1 year'],
    ['Annual discount', '—', 'extra 10% off for 12+ seats']]
    .map((row, i) => row.map((c, j) => `<rect x="${60 + [0, 470, 790][j]}" y="${120 + i * 62}" width="${[470, 320, 350][j]}" height="62" fill="${i === 0 ? '#eef2f8' : i % 2 ? '#fff' : '#fafafa'}" stroke="#ddd"/><text x="${72 + [0, 470, 790][j]}" y="${157 + i * 62}" font-family="Segoe UI" font-size="16" font-weight="${i === 0 ? 700 : 400}">${esc(c)}</text>`).join('')).join('')}`);
const trace = windowSvg('Terminal - node', `
  <rect x="0" y="36" width="${W}" height="${H - 36}" fill="#0c0c0c"/>
  ${lines([
    '$ node report.js',
    'TypeError: Cannot read properties of undefined (reading \'total\')',
    '    at summarize (report.js:9:28)',
    '    at main (report.js:15:3)',
    '',
    '--- report.js ---',
    ' 1  const orders = [{ id: 1, items: [{ price: 5 }] }, { id: 2, items: [] }];',
    ' 2',
    ' 3  function totals(order) {',
    ' 4    if (!order.items.length) return;',
    ' 5    return { total: order.items.reduce((s, i) => s + i.price, 0) };',
    ' 6  }',
    ' 7',
    ' 8  function summarize(list) {',
    ' 9    return list.map(o => totals(o).total).reduce((a, b) => a + b, 0);',
    '10  }',
    '11',
    '15  main(); // calls summarize(orders)',
  ], 30, 70, { color: '#cccccc', size: 16, gap: 25 })}`);

const CASES = [
  { name: 'where is Save', q: 'Where is the save button?', svg: editor, hard: false },
  { name: "this window's title", q: "What's the title of this window?", svg: report, hard: false },
  { name: '2+2 on a calculator', q: "What's two plus two on this calculator?", svg: calculator, hard: false },
  { name: 'explain a recursive function', q: 'Can you explain what this function computes and how the recursion works?', svg: code, hard: true },
  { name: 'compare two pricing plans', q: 'We are 12 people and need 3 terabytes and SSO, billed annually. Which plan is cheaper per year, and by how much?', svg: pricing, hard: true },
  { name: 'find the bug from a stack trace', q: 'Why is this crashing? Find the bug.', svg: trace, hard: true },
];
const MAX_THINK = 2;

const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
const talk = pick('talk', brain.catalog), think = pick('think', brain.catalog);
console.log(`talk ${talk?.model} ${talk?.effort} ${talk?.serviceTier || 'no tier'} · think ${think?.model} ${think?.effort} ${think?.serviceTier || 'no tier'}`);
if (!talk || !think || talk.model === think.model) { console.log('deep-probe FAIL: no separate think model on this plan'); brain.stop(); process.exit(1); }

const shot = { width: W, height: H, hasCursor: false };
const words = t => t.split(/\s+/).filter(Boolean).length;
async function ask(c, use, { escalated = false } = {}) {
  const png = await sharp(Buffer.from(c.svg)).png().toBuffer();
  const text = buildUserText(c.q, [], [shot], 'answer', null, { access: 'ask', deep: escalated ? 'off' : 'on', escalated });
  const parser = new StreamParser({ deep: !escalated }); const segs = []; let handed = false;
  const r = await brain.ask({ text, images: ['data:image/png;base64,' + png.toString('base64')], model: use.model, effort: use.effort, serviceTier: use.serviceTier, ...(escalated && { timeoutMs: 120_000 }),
    onDelta: d => { segs.push(...parser.push(d)); if (parser.deep && !handed) { handed = true; brain.interrupt(); } } });
  segs.push(...parser.end());
  return { r, parser, spoken: segs.map(s => s.text).filter(Boolean).join(' ') };
}

let right = 0, thinkBad = 0, thinkRuns = 0; const toThink = [];
for (const c of CASES) {
  const { r, parser, spoken } = await ask(c, talk);
  const deep = !!parser.deep, bridgeOk = !deep || (words(spoken) <= 15 && words(spoken) >= 1);
  const ok = deep === c.hard && bridgeOk;
  if (ok) right++;
  if (deep && c.hard) toThink.push(c);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${c.name}: ${deep ? `escalated, bridge "${spoken}" (${words(spoken)} words)` : 'answered'} [${r.model} first delta ${r.firstDeltaMs ?? '-'}ms, total ${r.totalMs ?? '-'}ms]`);
  if (!ok) console.log('  raw:', (r.text || parser.full).slice(0, 400));
}
for (const c of toThink.slice(0, MAX_THINK)) {
  thinkRuns++;
  const { r, spoken } = await ask(c, think, { escalated: true });
  const bad = /\[\s*DEEP/i.test(r.text || '') || !spoken;
  if (bad) thinkBad++;
  console.log(`${bad ? 'FAIL' : 'PASS'} thinker on ${c.name}: ${spoken.slice(0, 160)}${spoken.length > 160 ? '…' : ''} [${r.model} first delta ${r.firstDeltaMs ?? '-'}ms, total ${r.totalMs ?? '-'}ms]`);
  if (bad) console.log('  raw:', (r.text || '').slice(0, 400));
}
const pass = right >= 5 && thinkBad === 0 && thinkRuns > 0;
console.log(`deep-probe ${pass ? 'PASS' : 'FAIL'}: routing ${right}/${CASES.length}, thinker ${thinkRuns - thinkBad}/${thinkRuns} without [DEEP]`);
brain.stop(); process.exit(pass ? 0 : 1);
