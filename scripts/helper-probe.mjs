// Real Codex check of the everyday helpers (3 calls on your ChatGPT allowance), with the turn text main builds:
// 1. the webmail fixture (test/fixtures/email-screen.png, from scripts/helper-probe/render.js) plus "draft a reply
//    saying I'll be there" -> exactly one [DRAFT] and no CLICK at all (sending is the user's separate ask);
// 2. a messy clipboard sample plus "clean up what I copied as a markdown table" -> one [CLIPBOARD] with a '|' table;
// 3. a MODE: recall turn over two sample session notes -> a spoken answer with no tags.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser, cleanSpeech, recallText, REPLY_HINT } = require('../src/prompt.js');
const { replyIntent, clipboardIntent, recallIntent } = require('../src/intents.js');
const { modeFor } = require('../src/modes.js');

const png = readFileSync(new URL('../test/fixtures/email-screen.png', import.meta.url));
const shot = { width: png.readUInt32BE(16), height: png.readUInt32BE(20), hasCursor: true, cursorX: 900, cursorY: 420 };
const img = 'data:image/png;base64,' + png.toString('base64');
const style = modeFor('buddy').styleLine;
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;

async function ask(name, text, images) {
  console.log(`\n--- ${name}\n${text}`);
  const parser = new StreamParser(), t = Date.now();
  const r = await brain.ask({ text, images, onDelta: d => parser.push(d) });
  parser.end();
  const raw = r.text || parser.full;
  console.log(`\nRAW (${Date.now() - t}ms): ${raw}\nSPOKEN: ${cleanSpeech(raw)}`);
  return { raw, parser };
}

const results = {};
{ // 1. draft a reply
  const said = "draft a reply saying I'll be there";
  const { raw, parser } = await ask('draft', buildUserText(said, [], [shot], 'answer', null, { access: 'ask', style, hint: replyIntent(said) ? REPLY_HINT : '' }), [img]);
  const drafts = (raw.match(/\[DRAFT\s*!?\s*:/gi) || []).length, clicks = raw.match(/\[(?:CLICK|DOUBLECLICK)\s*!?\s*:[^\]]*\]/gi) || [];
  results.draft = drafts === 1 && !clicks.length && parser.action?.kind === 'paste' && /there/i.test(parser.action.text);
  console.log(`draft: ${results.draft ? 'PASS' : 'FAIL'}, ${drafts} DRAFT tags, clicks: ${clicks.join(' ') || 'none'}\n${parser.action?.text ?? '(no paste action)'}`);
}
{ // 2. clean up the clipboard
  const said = 'clean up what I copied as a markdown table';
  const { raw, parser } = await ask('clipboard', buildUserText(said, [], [shot], 'answer', null, { access: 'ask', style, clipboard: clipboardIntent(said) ? '  Name ,Qty\nfoo , 1\n' : null }), [img]);
  const tags = (raw.match(/\[CLIPBOARD\s*!?\s*:/gi) || []).length, text = parser.action?.kind === 'copy' ? parser.action.text : '';
  results.clipboard = tags === 1 && text.includes('|') && /Name/.test(text) && /foo/.test(text);
  console.log(`clipboard: ${results.clipboard ? 'PASS' : 'FAIL'}, ${tags} CLIPBOARD tags\n${text || '(no copy action)'}`);
}
{ // 3. what was I doing yesterday (sample notes, text only)
  const said = 'what was I doing yesterday';
  const q = recallIntent(said, Date.now());
  const notes = [
    { date: q.fromDate, time: '09:12', text: '- Done: Helped tidy the Q3 budget spreadsheet and fixed a broken SUM formula.\n- Counts: 6 questions, 2 screen actions, 0 agent tasks, 0 lessons.\n- Send the budget to Lee.' },
    { date: q.fromDate, time: '15:40', text: '- Done: Started a Codex agent that renamed the trip photos by date.\n- None recorded.\n- Check the renamed photos.' },
  ];
  const { raw } = await ask('recall', buildUserText(recallText(said, q.label, notes), [], [], 'recall', null, { access: 'ask', style }), []);
  results.recall = !/\[[A-Z]+\s*!?\s*[:|]/.test(raw) && /budget|spreadsheet/i.test(raw) && /photo/i.test(raw);
  console.log(`recall: ${results.recall ? 'PASS' : 'FAIL'}`);
}
const pass = Object.values(results).every(Boolean);
console.log(`\n${JSON.stringify(results)}\nhelper-probe ${pass ? 'PASS' : 'FAIL'}`);
brain.stop(); process.exit(pass ? 0 : 1);
