// Real Codex check that the model picks fitting drawings for visual-learner questions (uses your ChatGPT allowance;
// 8 turns, fails past 10). On the work-order fixture (1000x650): "show me" marks BOTH unfinished rows (WO-1042 at
// y~330, WO-1043 at y~390), the flow question draws a sketch, a zoom covers the status filter (115,211), a chart is a
// bars SKETCH, "just show me" a move is a demo or route ARROW with no action. On the mail fixture (1412x840: folders
// x < 245, message list 246-576, reading pane > 577): the parts are three fill BOXes, replying to Dana is ordered
// Reply -> reply box -> Send (or one route to Send) with ok/no, the Inbox count "(3)" (74,77) gets a CALLOUT.
// No tag or style word is ever spoken.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser, STYLE_WORDS } = require('../src/prompt.js');
const png = f => 'data:image/png;base64,' + readFileSync(new URL(`../test/fixtures/${f}`, import.meta.url)).toString('base64');
const SCREENS = {
  work: { img: png('synthetic-screen.png'), width: 1000, height: 650, cursorX: 500, cursorY: 300 },
  mail: { img: png('email-screen.png'), width: 1412, height: 840, cursorX: 700, cursorY: 420 },
};
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;

const covers = (v, y) => ('y' in v ? Math.abs(v.y - y) <= ('r' in v ? Math.max(v.r, 20) : 20) : Math.min(v.y1, v.y2) - 10 <= y && Math.max(v.y1, v.y2) + 10 >= y);
const inBox = (v, x, y, pad = 0) => ('x1' in v ? Math.min(v.x1, v.x2) - pad <= x && Math.max(v.x1, v.x2) + pad >= x && Math.min(v.y1, v.y2) - pad <= y && Math.max(v.y1, v.y2) + pad >= y
  : Math.hypot(v.x - x, v.y - y) <= ('r' in v ? v.r : 0) + pad);
const centre = v => ('x1' in v ? [(v.x1 + v.x2) / 2, (v.y1 + v.y2) / 2] : [v.x, v.y]);
const near = (v, x, y, d) => { const [cx, cy] = centre(v); return Math.hypot(cx - x, cy - y) <= d || inBox(v, x, y); };
const forms = v => v.forms || [];
const REPLY = [643, 321], REPLY_ALL = [730, 321], BOXC = [995, 429], SEND = [649, 539];

const QUESTIONS = [
  ['work', 'Which work orders are not finished yet? Show me.', vs => ({ 'WO-1042 marked': vs.some(v => covers(v, 330)), 'WO-1043 marked': vs.some(v => covers(v, 390)) })],
  ['work', 'Explain how a work order moves through these statuses, draw it for me.', vs => ({ 'sketch drawn': vs.some(v => v.kind === 'sketch') })],
  ['mail', 'What are the main parts of this screen?', vs => {
    const cx = vs.filter(v => v.kind === 'box' && forms(v).includes('fill')).map(v => centre(v)[0]);
    return { 'three fill regions (folders, list, pane)': cx.length >= 3 && cx.some(x => x < 245) && cx.some(x => x >= 246 && x <= 576) && cx.some(x => x > 577) };
  }],
  ['mail', 'How do I reply only to Dana? Show me step by step.', vs => {
    const at = pred => vs.findIndex(pred), r = at(v => v.kind !== 'sketch' && near(v, ...REPLY, 40) && v.tone !== 'no'), b = at(v => v.kind !== 'sketch' && near(v, ...BOXC, 150)), s = at(v => v.kind !== 'sketch' && near(v, ...SEND, 40));
    const route = vs.some(v => v.kind === 'arrow' && v.pts?.length >= 3 && Math.hypot(v.x2 - SEND[0], v.y2 - SEND[1]) <= 40);
    return { 'Reply -> reply box -> Send (or a route to Send)': (r >= 0 && b > r && s > b) || route,
      'ok near Reply or no near Reply all': vs.some(v => (v.tone === 'ok' && near(v, ...REPLY, 40)) || (v.tone === 'no' && near(v, ...REPLY_ALL, 40))) };
  }],
  ['mail', 'What does the number next to Inbox mean?', vs => ({ 'callout on the Inbox count': vs.some(v => v.kind === 'callout' && Math.hypot(v.x - 74, v.y - 77) <= 60) })],
  ['work', "I can't read the filter dropdown, zoom in.", vs => ({ 'zoom covers the filter': vs.some(v => ['circle', 'box'].includes(v.kind) && forms(v).includes('zoom') && inBox(v, 115, 211, 10)) })],
  ['work', 'Make me a quick chart of how many orders are in each status.', vs => ({ 'bars sketch with 3+ numbers': vs.some(v => v.kind === 'sketch' && v.layout === 'bars' && Object.values(v.values || {}).filter(n => typeof n === 'number').length >= 3) })],
  ['work', "How do I move this work order to Done? Just show me, don't do it.", (vs, segs) => ({
    'demo or route ARROW': vs.some(v => v.kind === 'arrow' && (forms(v).includes('demo') || v.pts?.length >= 3)), 'no action': !segs.some(s => s.action) })],
];
const SPOKEN = new RegExp(`\\b(POINT|CIRCLE|BOX|HIGHLIGHT|SKETCH|ARROW|UNDERLINE|CALLOUT|SPOTLIGHT)\\b|\\[|:(${[...STYLE_WORDS].join('|')})\\b`);
// DRAW_PROBE_ONLY=1,3,4 re-runs just those questions (1-based), to keep a re-check within the turn budget.
const only = process.env.DRAW_PROBE_ONLY ? process.env.DRAW_PROBE_ONLY.split(',').map(Number) : null;
const checks = {};
let turns = 0;
for (const [screen, q, check] of QUESTIONS.filter((_, i) => !only || only.includes(i + 1))) {
  const S = SCREENS[screen], parser = new StreamParser(), segs = [], t = Date.now();
  turns++;
  const r = await brain.ask({ text: buildUserText(q, [], [{ width: S.width, height: S.height, hasCursor: true, cursorX: S.cursorX, cursorY: S.cursorY }]), images: [S.img], onDelta: d => segs.push(...parser.push(d)) });
  segs.push(...parser.end());
  console.log(`\nQ: ${q} (${Date.now() - t}ms)\nRAW: ${r.text}`);
  for (const s of segs) console.log('  seg:', JSON.stringify(s));
  Object.assign(checks, check(segs.flatMap(s => [s.point, ...s.marks]).filter(Boolean), segs));
  checks[`no tag spoken (${q.slice(0, 14)})`] = !segs.some(s => SPOKEN.test(s.text));
}
brain.stop();
console.log('\n' + JSON.stringify(checks, null, 2));
console.log(`turns: ${turns} (max 10)`);
const pass = turns <= 10 && Object.values(checks).every(Boolean);
console.log(pass ? 'draw-probe PASS' : 'draw-probe FAIL');
process.exit(pass ? 0 : 1);
