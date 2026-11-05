const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sanitizeEvent, createEventLog, categorize, redactLog, localDate } = require('../src/events');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-events-'));
const DAY = 86_400_000;

test('sanitizeEvent keeps only whitelisted, well-typed fields', () => {
  assert.deepStrictEqual(sanitizeEvent('turn', { transcriptMs: 412.6, firstAudioMs: 1800, model: 'gpt-6-luna', category: 'where-is', text: 'where is save', answer: 'here', points: 1, failed: false }),
    { transcriptMs: 413, firstAudioMs: 1800, points: 1, model: 'gpt-6-luna', category: 'where-is', failed: false });
  assert.deepStrictEqual(sanitizeEvent('turn', { totalMs: NaN, firstTokenMs: Infinity, points: '3', failed: 'yes' }), {});
  assert.deepStrictEqual(sanitizeEvent('action', { kind: 'click', outcome: 'approved', by: 'enter', label: 'Save', risky: true, goal: 'save the file' }), { kind: 'click', outcome: 'approved', by: 'enter', risky: true });
  assert.strictEqual(sanitizeEvent('nonsense', { a: 1 }), null);
  assert.deepStrictEqual(sanitizeEvent('feature', null), {});
});

test('sanitizeEvent: enum strings are one short token, so no sentence or path fits', () => {
  assert.deepStrictEqual(sanitizeEvent('action', { reason: 'look only', kind: 'x'.repeat(61) }), {});
  assert.deepStrictEqual(sanitizeEvent('error', { code: 'C:\\Users\\me\\secret.txt', where: 'turn' }), { where: 'turn' });
  assert.deepStrictEqual(sanitizeEvent('level', { from: 'ask', to: 'auto', by: 'voice' }), { from: 'ask', to: 'auto', by: 'voice' });
  assert.deepStrictEqual(sanitizeEvent('agent', { phase: 'end', durationMs: 1234.4, filesChanged: 3, cancelled: false, title: 'fix tests', folder: 'D:\\x' }), { phase: 'end', durationMs: 1234, filesChanged: 3, cancelled: false });
});

test('createEventLog writes daily JSONL lines and reads a range back', () => {
  const dir = tmp();
  let t = new Date(2026, 10, 2, 10, 0).getTime();
  const log = createEventLog(dir, { now: () => t });
  assert.ok(log.record('turn', { totalMs: 2000, text: 'secret words' }));
  assert.strictEqual(log.record('bogus', {}), false);
  t += DAY;
  log.record('feature', { name: 'ink' });
  const files = fs.readdirSync(dir).sort();
  assert.deepStrictEqual(files, ['events-2026-11-02.jsonl', 'events-2026-11-03.jsonl']);
  const line = JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8'));
  assert.deepStrictEqual(Object.keys(line), ['t', 'type', 'totalMs']);
  assert.ok(!fs.readFileSync(path.join(dir, files[0]), 'utf8').includes('secret'));
  assert.deepStrictEqual(log.readRange(t - 2 * DAY, t).map(e => e.type), ['turn', 'feature']);
  assert.deepStrictEqual(log.readRange(t - 60_000, t).map(e => e.type), ['feature']);
});

test('createEventLog rotates to .1 past the size cap', () => {
  const dir = tmp();
  const t = new Date(2026, 10, 2, 10, 0).getTime();
  const log = createEventLog(dir, { now: () => t, maxFileBytes: 300 });
  for (let i = 0; i < 12; i++) log.record('turn', { totalMs: i, model: 'gpt-6-luna' });
  const files = fs.readdirSync(dir).sort();
  assert.deepStrictEqual(files, ['events-2026-11-02.jsonl', 'events-2026-11-02.jsonl.1']);
  for (const f of files) assert.ok(fs.statSync(path.join(dir, f)).size <= 300);
  const got = log.readRange(t - DAY, t + DAY).map(e => e.totalMs);
  assert.strictEqual(got.at(-1), 11); // the newest survive
});

test('createEventLog prunes by age and by total size, never today', () => {
  const dir = tmp();
  let t = new Date(2026, 10, 1, 12, 0).getTime();
  const log = createEventLog(dir, { now: () => t, keepDays: 2, maxTotalBytes: 400 });
  for (let d = 0; d < 5; d++) { for (let i = 0; i < 4; i++) log.record('turn', { totalMs: 1000 + i, model: 'gpt-6-luna' }); t += DAY; }
  const files = fs.readdirSync(dir).sort();
  assert.ok(!files.includes('events-2026-11-01.jsonl') && !files.includes('events-2026-11-02.jsonl'), files.join());
  assert.ok(files.includes('events-2026-11-05.jsonl'));
  const older = files.filter(f => f !== 'events-2026-11-05.jsonl').reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(older > 0 && older <= 400, `older files ${older} bytes`); // today's live file is never pruned
});

test('localDate is the local calendar date', () => {
  assert.strictEqual(localDate(new Date(2026, 0, 5, 23, 59).getTime()), '2026-01-05');
});

test('categorize: coarse keyword categories', () => {
  const cases = {
    'Hey buddy, where is the save button on this screen?': 'where-is',
    'how do I add a column in excel': 'how-to',
    'what does this error mean': 'explain',
    'click the blue button': 'act',
    'can you open settings for me': 'act',
    'write a script in my repo that renames the photos': 'delegate',
    'teach me how to use pivot tables': 'teach',
    'remember that my standup is at 9:30': 'remember',
    'remind me in 20 minutes to call Sam': 'reminder',
    'set a timer for 10 minutes': 'reminder',
    'summarize this page': 'summarize',
    'draft a reply to this email': 'reply',
    'clean up what I copied': 'clipboard',
    'what was I doing yesterday': 'recall',
    'thanks buddy': 'chit-chat',
    'banana': 'other',
    '': 'other',
  };
  for (const [text, cat] of Object.entries(cases)) assert.strictEqual(categorize(text), cat, text);
});

test('redactLog drops transcript lines and cuts user text after ": "', () => {
  const ts = '[2026-11-04T10:00:00.000Z]';
  const input = [
    `${ts} heard (412ms): where is my bank password`,
    `${ts} answer (completed, first token 900ms, total 2000ms): It's at the top.`,
    `${ts} reply to "Click Save": yes`,
    `${ts} lesson start: pivot tables for payroll`,
    `${ts} caption: hello`,
    `${ts} agent a1 | {"type":"item.completed","item":{"text":"secret"}}`,
    `${ts} agent a1 done: fix tests | All 12 tests pass now`,
    `${ts} action proposed: Click "Pay rent" (step 1/10, ask: ask)`,
    `${ts} action approved by enter (click): Pay rent`,
    `${ts} agent a2 queued: rename photos in D:\\Photos`,
    `${ts} plan approved: book flights (3 steps)`,
    `${ts} act loop done after 2 steps: Sent the email to Sam`,
    `${ts} action auto click Notes box`, // v0.3 / Task 1 formats with the label inline
    `${ts} action level switch to Autopilot approved by enter`,
    `${ts} agent task "tidy downloads" waits for a folder (not set)`,
    `${ts} codex ready in 900ms, model=gpt-6-luna`,
    `${ts} access: ask -> auto (voice)`,
    `${ts} settings changed: voice`,
  ].join('\n');
  const out = redactLog(input);
  for (const s of ['password', "It's at", 'yes', 'pivot', 'hello', 'secret', 'All 12', 'Pay rent', 'rename photos', 'book flights', 'Sam', 'Notes box', 'Autopilot', 'tidy']) assert.ok(!out.includes(s), s);
  assert.ok(!/heard \(|answer \(/.test(out));
  assert.deepStrictEqual(out.split('\n'), [
    `${ts} action proposed: [redacted]`,
    `${ts} action approved by enter (click): [redacted]`,
    `${ts} agent a2 queued: [redacted]`,
    `${ts} plan approved: [redacted]`,
    `${ts} act loop done after 2 steps: [redacted]`,
    `${ts} action auto [redacted]`,
    `${ts} action level [redacted]`,
    `${ts} agent task [redacted]`,
    `${ts} codex ready in 900ms, model=gpt-6-luna`,
    `${ts} access: ask -> auto (voice)`,
    `${ts} settings changed: voice`,
  ]);
});

test('redactLog cuts the task title out of an agent note name; session note names stay', () => {
  const ts = '[2026-11-04T12:00:00.000Z]';
  const out = redactLog([
    `${ts} vault write 2026-11-04 1200 Cursor Buddy - agent email Sam the Q3 layoffs list.md ok (agent a1)`,
    `${ts} vault write agent a1 note ok`,
    `${ts} vault write 2026-11-04 1200 Cursor Buddy - session.md ok (quit)`,
  ].join('\n'));
  assert.ok(!/layoffs|Sam/.test(out));
  assert.deepStrictEqual(out.split('\n'), [`${ts} vault write [redacted]`, `${ts} vault write agent a1 note ok`, `${ts} vault write 2026-11-04 1200 Cursor Buddy - session.md ok (quit)`]);
});

test('turn keeps brain, escalated and both latencies; agent keeps tier and model; the why never lands', () => {
  const t = sanitizeEvent('turn', { brain: 'think', escalated: true, bridgeAudioMs: 1710.4, deepFirstAudioMs: 6900, model: 'gpt-6.1-sol', why: 'explaining the code on screen', deepWhy: 'code' });
  assert.deepStrictEqual(t, { bridgeAudioMs: 1710, deepFirstAudioMs: 6900, model: 'gpt-6.1-sol', brain: 'think', escalated: true });
  assert.deepStrictEqual(sanitizeEvent('agent', { phase: 'start', tier: 'deep', model: 'gpt-6-astra', title: 'Refactor parser' }), { phase: 'start', tier: 'deep', model: 'gpt-6-astra' });
});

test('turn keeps marksDropped (marks over the per-answer limit), never their labels', () => {
  assert.deepStrictEqual(sanitizeEvent('turn', { marks: 8, marksDropped: 3, dropped: ['Reply', 'Send'] }), { marks: 8, marksDropped: 3 });
});

test('sanitizeEvent: correction and learn events are enums and counts only', () => {
  assert.deepStrictEqual(sanitizeEvent('correction', { signal: 'moved-on', app: 'winword', committed: true, text: 'no the other one', right: 'File > Export' }), { signal: 'moved-on', app: 'winword', committed: true });
  assert.deepStrictEqual(sanitizeEvent('learn', { what: 'rule', op: 'add', by: 'voice', count: 2.4, text: 'Always explain shortcuts.' }), { what: 'rule', op: 'add', by: 'voice', count: 2 });
  assert.deepStrictEqual(sanitizeEvent('correction', { app: 'Report.docx - Word' }), {});
});

test('redactLog drops the log lines that echo what Buddy learned (SPEC §11.10)', () => {
  const out = redactLog([
    '[2026-11-05T02:00:00.000Z] learned: rule added (everywhere): Always explain shortcuts.',
    '[2026-11-05T02:00:01.000Z] learned: lesson added (quiet, winword): "save as pdf" not "click Save As", wanted "click Export"',
    '[2026-11-05T02:00:02.000Z] learned: recipe run 3 (winword, 3 steps): save as pdf',
    '[2026-11-05T02:00:03.000Z] correction: phrase',
    '[2026-11-05T02:00:04.000Z] learned shots pruned: 1 with a lesson, 0 orphaned',
  ].join('\n'));
  assert.doesNotMatch(out, /shortcuts|save as pdf|Export/);
  assert.match(out, /correction: phrase/);
  assert.match(out, /learned shots pruned/);
});

test('sanitizeEvent keeps the learning events enum-only', () => {
  assert.deepStrictEqual(sanitizeEvent('correction', { signal: 'phrase', app: 'winword', committed: true, text: 'no, the blue one' }), { signal: 'phrase', app: 'winword', committed: true });
  assert.deepStrictEqual(sanitizeEvent('learn', { what: 'recipe', op: 'promote', by: 'auto', goal: 'save as pdf' }), { what: 'recipe', op: 'promote', by: 'auto' });
});

test('diagnosticsAllowed: the export holds the log, settings and event files, never what Buddy learned', () => {
  const { diagnosticsAllowed } = require('../src/events');
  for (const n of ['buddy.log', 'settings.json', 'events/events-2026-11-05.jsonl', 'events/events-2026-11-05.jsonl.1']) assert.ok(diagnosticsAllowed(n), n);
  for (const n of ['learned.json', 'learned.json.tmp', 'learned-shots/l1.jpg', 'history.json', 'reminders.json', 'agents.json', 'events/learned.json']) assert.ok(!diagnosticsAllowed(n), n);
  const main = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /entries\.filter\(e => diagnosticsAllowed\(e\.name\)\)/, 'diagnosticsEntries filters by name');
});
