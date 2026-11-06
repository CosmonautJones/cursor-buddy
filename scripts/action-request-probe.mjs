// Live model-only probe on a synthetic screen. Never clicks, types or starts an agent.
// First run: npx electron scripts/history-check/main.js
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const assert = require('node:assert/strict');
const { CodexBrain } = require('../src/codex');
const { SYSTEM_PROMPT, buildUserText, StreamParser, responseText, cleanSpeech } = require('../src/prompt');
const { actGoalText } = require('../src/actions');
const { executionDecision } = require('../src/policy');
const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const start = source.indexOf('function deliverSegment('), end = source.indexOf('\n}', start) + 2;
function assertQuiet(result) {
  const speech = [], actions = [];
  const deliver = require('node:vm').runInNewContext(`(${source.slice(start, end)})`, { proposeAction: a => actions.push(a), toEngine: (_channel, s) => speech.push(s.text) });
  const quiet = ['run', 'run-shown'].includes(executionDecision(result.parser.action, 'auto').decision);
  for (const segment of result.segments) deliver(segment, quiet);
  assert.equal(actions.length, 1, 'one action dispatched independently of speech');
  assert.equal(speech.join(''), '', 'runtime must suppress all routine narration');
}

const png = readFileSync(new URL('../test-results/action-prompt-fixture.png', import.meta.url));
const shot = { width: png.readUInt32BE(16), height: png.readUInt32BE(20), hasCursor: true, cursorX: 280, cursorY: 230 };
const images = ['data:image/png;base64,' + png.toString('base64')];
const draft = `Build a multiplayer WebGL space racing game with customizable ships. Use the working title Starling Circuit.

Ship design: let players adjust engines, wings, armor and paint. Show mass, handling and speed before saving a blueprint.

Racing: support private lobbies for up to eight friends. Add checkpoint timing, drift boosts, three laps, a countdown and a finish leaderboard.

Track editor: place gates, hazards and decorations on a snap grid. Validate that every checkpoint is reachable before sharing a track.

Controls: use WASD for movement, Space for boost and R to reset. Include a short tutorial with practice gates and clear instructions.

Presentation: use readable HUD elements, a minimap, smooth camera motion and reduced-motion settings. Keep menu text legible on small screens.

Deliverable: provide a playable browser prototype with one sample track, three ship presets and a README explaining how to run it locally.`;
const history = [{ user: 'Write me a game prompt with the title Starling Circuit.', assistant: draft }];
const brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, log: () => {} });
const results = [];
async function ask(name, text, access, mode = 'answer', memory = history) {
  const parser = new StreamParser(), segments = [];
  const r = await brain.ask({ text: buildUserText(text, memory, [shot], mode, null, { access, deep: 'off' }), images, onDelta: d => segments.push(...parser.push(d)) });
  segments.push(...parser.end());
  const row = { name, access, raw: r.text || parser.full, action: parser.action?.kind || null, firstDeltaMs: r.firstDeltaMs, totalMs: r.totalMs };
  results.push(row); console.log(JSON.stringify({ ...row, raw: undefined, modelNarration: cleanSpeech(row.raw), characters: row.raw.length }));
  return { parser, r, segments };
}
try {
  await brain.start();
  const goal = 'Type the whole prompt you just wrote into the game prompt box for me. Do it, do not read it to me. Do not press Build.';
  const first = await ask('explicit insertion', goal, 'auto');
  assert.ok(['click', 'paste', 'type'].includes(first.parser.action?.kind), 'explicit request must propose an action');
  assertQuiet(first);
  let inserted = first;
  if (first.parser.action.kind === 'click') inserted = await ask('after focusing', actGoalText(goal, [{ label: 'click Game prompt', result: 'done' }], 10), 'auto', 'act', [...history, { user: goal, assistant: responseText(first.r.text) }]);
  assert.ok(['paste', 'type'].includes(inserted.parser.action?.kind), 'focused field must receive text');
  assert.equal(inserted.parser.action.kind, 'paste', 'long text must use DRAFT');
  assertQuiet(inserted);
  assert.equal(inserted.parser.action.text, draft.trimEnd(), 'must preserve the whole previous draft');
  const plan = await ask('plan access', goal, 'plan');
  assert.equal(plan.parser.action, null);
  assert.ok(plan.parser.teach.some(t => t.kind === 'plan'));
  const look = await ask('look access', goal, 'look');
  if (look.parser.action) {
    console.log('Model proposed an action in Look mode; verifying the runtime rejects it.');
    assert.equal(executionDecision(look.parser.action, 'look').decision, 'block');
  }
  const caps = await ask('capability awareness', 'Can you type text into this box for me, or can you only tell me what to type?', 'auto');
  assert.ok(!/can(?:not|'t) (?:type|paste|interact)/i.test(caps.r.text));
  console.log('PASS: quiet action delivery, remembered draft, plan/runtime Look boundaries, capability awareness.');
} finally {
  writeFileSync(new URL('../test-results/action-request-probe.json', import.meta.url), JSON.stringify(results, null, 2));
  brain.stop();
}
