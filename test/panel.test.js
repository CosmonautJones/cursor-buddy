const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { foldHistory, middleTruncate, modelName, sentenceCase, lessonLine, recipeBadge, appLevelLabel, checkLine } = require('../src/panel/view');

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel', 'panel.html'), 'utf8');
const panelJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel', 'panel.js'), 'utf8');

test('panel: every checkbox is a switch (role=switch, .toggle)', () => {
  const boxes = html.match(/<input[^>]*type="checkbox"[^>]*>/g) || [];
  assert.ok(boxes.length >= 8, `found ${boxes.length}`);
  for (const b of boxes) {
    assert.match(b, /role="switch"/, b);
    assert.match(b, /class="toggle"/, b);
  }
});

test('panel: no plain selects, every radio sits in a segmented radiogroup', () => {
  for (const s of html.match(/<select[^>]*>/g) || []) assert.match(s, /class="popup"/, s);
  const groups = html.match(/<div class="segmented[^"]*" role="radiogroup"[\s\S]*?<\/div>/g) || [];
  const inGroups = groups.join('').match(/type="radio"/g)?.length || 0;
  assert.strictEqual(inGroups, (html.match(/type="radio"/g) || []).length);
  assert.ok(!/Lessons: say/.test(html), 'the lessons paragraph moved into the Learner description');
});

test('foldHistory: act-loop continuations fold into the request that started them', () => {
  const items = [
    { user: 'what is this', assistant: 'A chart.', at: '1' },
    { user: 'filter to open', assistant: 'Opening the filter.', at: '2' },
    { user: '(continuing) filter to open', assistant: 'Choosing Open.', at: '3' },
    { user: '(continuing) filter to open', assistant: "Done. The filter's on Open.", at: '4' },
    { user: 'thanks', assistant: 'Anytime.', at: '5' },
  ];
  assert.deepStrictEqual(foldHistory(items), [
    { user: 'what is this', assistant: 'A chart.', at: '1', steps: 1, lines: ['A chart.'] },
    { user: 'filter to open', assistant: "Done. The filter's on Open.", at: '2', steps: 3, lines: ['Opening the filter.', 'Choosing Open.', "Done. The filter's on Open."] },
    { user: 'thanks', assistant: 'Anytime.', at: '5', steps: 1, lines: ['Anytime.'] },
  ]);
  // A continuation with no request before it (history trimmed) stands alone, without the prefix; an empty
  // continuation line keeps the previous answer.
  assert.deepStrictEqual(foldHistory([{ user: '(continuing) x', assistant: 'a', at: '1' }, { user: '(continuing) x', assistant: '', at: '2' }]),
    [{ user: 'x', assistant: 'a', at: '1', steps: 2, lines: ['a', ''] }]);
  // the request keeps its id and raw output; status and error follow its latest step
  const [f] = foldHistory([
    { id: 'r1', user: 'do it', assistant: 'Step one.', at: '1', status: 'complete', raw: 'r-one' },
    { id: 'r2', user: '(continuing) do it', assistant: '', at: '2', status: 'pending', raw: 'r-two' },
  ]);
  assert.deepStrictEqual([f.id, f.status, f.raw, f.steps], ['r1', 'pending', 'r-one\n\nr-two', 2]);
  assert.deepStrictEqual(foldHistory([]), []);
  assert.deepStrictEqual(foldHistory(undefined), []);
});

test('middleTruncate keeps the last folder whole when it fits', () => {
  assert.strictEqual(middleTruncate(String.raw`D:\code\app`, 34), String.raw`D:\code\app`);
  const vault = String.raw`C:\Users\Travis\Documents\Agent Collaboration Vault`;
  const t = middleTruncate(vault, 34);
  assert.strictEqual(t.length, 34);
  assert.ok(t.endsWith(String.raw`\Agent Collaboration Vault`) && t.startsWith('C:') && t.includes('…'), t);
  const long = middleTruncate(String.raw`C:\a\ ` + 'x'.repeat(60), 20); // the last folder alone is too long: plain middle cut
  assert.strictEqual(long.length, 20);
  assert.ok(long.startsWith('C:') && long.endsWith('xxxx') && long.includes('…'));
  assert.strictEqual(middleTruncate('a/b/c/very-long-folder-name', 16).length, 16);
  assert.strictEqual(middleTruncate('', 10), '');
});

test('modelName: plan model ids as a person reads them; others unchanged', () => {
  assert.strictEqual(modelName('gpt-6.1-sol'), '6.1 Sol');
  assert.strictEqual(modelName('gpt-6-luna'), '6 Luna');
  assert.strictEqual(modelName('gpt-5.6-codex-mini'), '5.6 Codex Mini');
  assert.strictEqual(modelName('o4-mini'), 'o4-mini');
  assert.strictEqual(modelName(''), '');
});

test('sentenceCase: first letter up, the rest kept', () => {
  assert.strictEqual(sentenceCase('tidy the notes folder'), 'Tidy the notes folder');
  assert.strictEqual(sentenceCase('fix README'), 'Fix README');
  assert.strictEqual(sentenceCase(''), '');
});

test('panel: a fifth tab, Learned, between Insights and Settings, with its two switches and four sections', () => {
  const tabs = [...html.matchAll(/data-tab="(\w+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(tabs, ['home', 'tasks', 'insights', 'learned', 'settings']);
  assert.match(html, /<div class="tab" id="tab-learned" role="tabpanel" hidden>/);
  for (const id of ['learning', 'learnShots']) assert.match(html, new RegExp(`<input type="checkbox" role="switch" class="toggle" id="${id}">`));
  assert.match(html, /Buddy learns from your corrections and the things you teach it\. It all stays on this PC\./);
  assert.match(html, /Up to 30, kept 30 days, never uploaded\. Turning this off deletes them\./);
  for (const id of ['learned-rules', 'learned-lessons', 'learned-routes', 'learned-apps', 'learned-clear', 'ins-learn']) assert.match(html, new RegExp(`id="${id}"`));
  const js = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel', 'panel.js'), 'utf8');
  const learned = js.slice(js.indexOf('function renderLearned'), js.indexOf('async function checkLearned'));
  assert.ok(learned.length > 1000);
  assert.doesNotMatch(learned, /innerHTML/, 'learned rows are built with el() only');
  assert.match(learned, /el\('div', 'segmented compact'\)[\s\S]*setAttribute\('role', 'radiogroup'\)/, 'the app level is a segmented radiogroup');
  for (const ch of ['learned:list', 'learned:update', 'learned:forget', 'learned:clear', 'learned:check']) assert.ok(js.includes(`'${ch}'`), ch);
});

test("lessonLine, recipeBadge, appLevelLabel, checkLine: the Learned tab's words", () => {
  const l = { kind: 'lesson', app: 'winword', ask: 'save as pdf', wrong: 'click Save As', right: 'click Export' };
  assert.strictEqual(lessonLine(l, { winword: 'Word' }), 'In Word: not Save As → Export');
  assert.strictEqual(lessonLine({ ...l, right: '' }, { winword: 'Word' }), 'In Word: not Save As');
  assert.strictEqual(lessonLine({ ...l, app: 'ledger' }), 'In Ledger: not Save As → Export');
  assert.strictEqual(lessonLine({ ...l, app: '', wrong: 'press Ctrl+S', right: 'the blue one' }), 'Not press Ctrl+S → the blue one');
  assert.strictEqual(recipeBadge({ status: 'trusted', clean: 4 }), 'Trusted · 4 runs');
  assert.strictEqual(recipeBadge({ status: 'draft', clean: 1 }), 'Learning · 1 run');
  assert.deepStrictEqual(['new', 'familiar', 'expert', 'x'].map(appLevelLabel), ['New', 'Familiar', 'Expert', 'New']);
  const checked = result => ({ ...l, checked: { at: 1, result } });
  assert.strictEqual(checkLine([checked('pass'), checked('pass'), checked('fail'), checked('unknown'), l, { kind: 'rule', checked: { at: 1, result: 'fail' } }]), '3 of 4 lessons hold');
  assert.strictEqual(checkLine([checked('fail')]), '0 of 1 lesson holds');
  assert.strictEqual(checkLine([l]), '');
});

test('access levels are explained in plain words, with the guardrail that holds at every level', () => {
  const { ACCESS_HELP, ACCESS_ALWAYS, accessHelp } = require('../src/panel/view');
  const { LEVELS, LEVEL_NAMES } = require('../src/policy');
  assert.deepStrictEqual(Object.keys(ACCESS_HELP), LEVELS);
  for (const l of LEVELS) {
    assert.strictEqual(ACCESS_HELP[l].name, LEVEL_NAMES[l], l); // the same names the voice and logs use
    assert.ok(accessHelp(l).startsWith(`${LEVEL_NAMES[l]}: `), l);
    assert.ok(ACCESS_HELP[l].text.length < 140, `${l} stays short`);
  }
  assert.match(ACCESS_HELP.look.text, /never clicks, types or starts agents/);
  assert.match(ACCESS_HELP.plan.text, /agent tasks still ask/);
  assert.match(ACCESS_HELP.auto.text, /starts agents without asking/);
  for (const w of ['sending', 'deleting', 'paying', 'installing', 'security', 'discarding', 'password']) assert.ok(ACCESS_ALWAYS.includes(w), w);
  assert.strictEqual(accessHelp('root'), '');
  assert.match(html, /id="access-always"/);
  assert.match(panelJs, /PanelView\.accessHelp\(r\.value\)/, 'each level carries its description as a tooltip');
});

test('panel: agent folders are a list with Add, Use and Remove, changed only through the checked channels', () => {
  assert.match(panelJs, /function renderFolders\(\)/);
  assert.match(html, /id="agent-pick"[^>]*>Add folder…</);
  for (const ch of ['agents:pick-folder', 'agents:use-folder', 'agents:remove-folder']) assert.ok(panelJs.includes(`'${ch}'`), ch);
  assert.ok(!/save\(\{\s*agentFolder/.test(panelJs), 'the panel never writes folders through settings:set');
  const main = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/main.js'), 'utf8');
  assert.match(main, /PANEL_UNSETTABLE = \['agentFolder', 'agentFolders'\]/);
  assert.match(main, /const agentFolderProblem = [^\n]*allowedAgentFolder\(folder, store\.get\(\)\.agentFolders/);
});
