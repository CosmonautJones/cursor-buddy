// Real Codex check of the Dev mode prompts (3 calls on your ChatGPT allowance, no agents are started):
// 1. Dev style at Ask once per task: two independent jobs must come back as 2-3 TASK tags in one answer.
// 2. Buddy style, same request: the parser still keeps one action.
// 3. MODE: review over a truncated diff: a short spoken review with no tags and no "send me the rest".
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { CodexBrain } = require('../src/codex.js');
const { SYSTEM_PROMPT, buildUserText, StreamParser, cleanSpeech } = require('../src/prompt.js');
const { modeFor } = require('../src/modes.js');
const { reviewText } = require('../src/agents.js');

const png = readFileSync(new URL('../test/fixtures/synthetic-screen.png', import.meta.url));
const shot = { width: 1000, height: 650, hasCursor: true, cursorX: 640, cursorY: 300 };
const img = 'data:image/png;base64,' + png.toString('base64');
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
await brain.start(); await brain.standby;
const ask = async (name, text, images, maxTasks) => {
  const parser = new StreamParser({ maxTasks }); const t = Date.now();
  const r = await brain.ask({ text, images, onDelta: d => parser.push(d) });
  parser.end();
  console.log(`\n--- ${name} (${Date.now() - t}ms)\n${r.text || parser.full}`);
  return { parser, raw: r.text || parser.full };
};
const said = 'Hand two separate jobs to agents in my folder: one writes notes.txt with a short todo list, and another writes hello.ps1 that prints hello. Run them side by side.';
const checks = {};
const dev = await ask('dev at plan', buildUserText(said, [], [shot], 'answer', null, { access: 'plan', style: modeFor('dev').styleLine }), [img], modeFor('dev').maxTasks);
checks.devFanOut = dev.parser.action?.kind === 'tasks' && dev.parser.action.tasks.length >= 2 && dev.parser.action.tasks.length <= 3;
if (dev.parser.action?.tasks) console.log(dev.parser.action.tasks.map(t => `  TASK ${t.title}${t.risky ? ' (risky)' : ''}: ${t.instructions}`).join('\n'));
const buddy = await ask('buddy at plan', buildUserText(said, [], [shot], 'answer', null, { access: 'plan', style: modeFor('buddy').styleLine }), [img], modeFor('buddy').maxTasks);
checks.buddyOneAction = buddy.parser.action?.kind !== 'tasks';
const diff = `git diff --stat:\n src/agents.js | 120 +++++---\n\ngit diff:\ndiff --git a/src/agents.js b/src/agents.js\n${'+// a long added block of code\n'.repeat(400)}`;
const review = await ask('review', buildUserText(reviewText({ title: 'task board', status: 'done', summary: 'Added a task board.', files: ['src/agents.js'] }, diff), [], [], 'review'), [], 1);
const spoken = cleanSpeech(review.raw);
checks.reviewSpoken = spoken.length > 30 && !/\[[A-Z]+!?:/.test(review.raw) && !/(share|send|paste|provide) (me )?(the )?(complete|full|rest|remaining)/i.test(spoken);
brain.stop();
console.log(JSON.stringify(checks, null, 2));
const pass = Object.values(checks).every(Boolean);
console.log(pass ? 'fanout-probe PASS' : 'fanout-probe FAIL');
process.exit(pass ? 0 : 1);
