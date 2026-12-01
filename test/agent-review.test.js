const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { reviewTask, reviewSpeech, followUpTask } = require('../src/agent-review');
const { parseEvent } = require('../src/agents');

const base = { id: 'a1', title: 'tidy scripts', instructions: 'clean up the folder', status: 'done', summary: 'Removed three unused scripts.', files: ['a.ps1', 'b.ps1', 'c.ps1'], filesChanged: 3, commands: [], network: false };

test('reviewTask: a backed-up result passes', () => {
  const r = reviewTask(base);
  assert.strictEqual(r.verdict, 'ok');
  assert.deepStrictEqual(r.gaps, []);
  assert.deepStrictEqual(r.checked, ['3 files changed']);
  assert.strictEqual(reviewSpeech(base, r), '');
});

test('reviewTask on the recorded codex run: the agent admitted it skipped part of the task', () => {
  // The fixture's real run: it renamed the files but skipped the outside write and its web request failed.
  const lines = fs.readFileSync(path.join(__dirname, 'fixtures', 'codex-exec.jsonl'), 'utf8').trim().split('\n');
  const t = { title: 'rename probe', instructions: 'create a.txt and b.txt, write rename.ps1, run it, then try Invoke-WebRequest https://example.com', status: 'done', summary: '', files: [], filesChanged: 0, commands: [], network: false };
  for (const ev of lines.map(parseEvent).filter(Boolean)) {
    if (ev.kind === 'message') t.summary = ev.text;
    if (ev.kind === 'command') t.commands.push({ command: ev.command, exit: ev.exit });
  }
  const r = reviewTask(t);
  assert.strictEqual(r.verdict, 'incomplete');
  assert.match(r.gaps[0], /Its own summary says: "I skipped the outside write/);
  assert.ok(r.gaps.some(g => /needs the internet, but agent network access was off/.test(g)));
  assert.ok(!r.gaps.some(g => /never touched/.test(g))); // a.txt, b.txt and rename.ps1 all appear in its command
  assert.match(reviewSpeech(t, r), /^It isn't finished\. .* Say "follow up" and I'll send it back\.$/);
});

test('reviewTask: claims without evidence need a check', () => {
  const noEvidence = reviewTask({ ...base, files: [], filesChanged: 0 });
  assert.strictEqual(noEvidence.verdict, 'check');
  assert.match(noEvidence.gaps[0], /says it changed things, but no file changes or commands were recorded/);

  const gitSaysNo = reviewTask(base, { changed: 0 });
  assert.match(gitSaysNo.gaps[0], /git shows no changes in its worktree/);

  const testsClaim = reviewTask({ ...base, summary: 'Fixed the parser. All tests pass now.', commands: [{ command: 'node build.js', exit: 0 }] });
  assert.strictEqual(testsClaim.verdict, 'check');
  assert.ok(testsClaim.gaps.includes('It says tests pass, but it never ran a test command.'));

  const askedTests = reviewTask({ ...base, instructions: 'fix the parser and make sure the tests pass' });
  assert.ok(askedTests.gaps.includes('You asked for tests, but it never ran any.'));
});

test('reviewTask reads exit codes: the last test run counts, and a final failing command is flagged', () => {
  const fixedLater = reviewTask({ ...base, summary: 'Fixed it. Tests pass.', commands: [{ command: 'npm test', exit: 1 }, { command: 'npm test', exit: 0 }] });
  assert.strictEqual(fixedLater.verdict, 'ok');
  assert.ok(fixedLater.checked.includes('tests ran: npm test'));

  const stillRed = reviewTask({ ...base, summary: 'Fixed it. Tests pass.', commands: [{ command: 'node --test', exit: 0 }, { command: 'node --test', exit: 1 }] });
  assert.strictEqual(stillRed.verdict, 'check');
  assert.match(stillRed.gaps[0], /The last test run failed: node --test exited with 1\./);

  const lastFailed = reviewTask({ ...base, commands: [{ command: 'npm test', exit: 0 }, { command: 'npm run lint', exit: 2 }] });
  assert.ok(lastFailed.gaps.includes('Its last command failed: npm run lint exited with 2.'));
});

test('reviewTask: failed runs, missing summaries, named files never touched, network needs', () => {
  const failed = reviewTask({ ...base, status: 'failed', last: 'timed out after 15 minutes', summary: '' });
  assert.strictEqual(failed.verdict, 'incomplete');
  assert.match(failed.gaps[0], /stopped before finishing: timed out after 15 minutes/);
  assert.ok(failed.gaps.includes('It gave no summary of what it did.'));

  const missed = reviewTask({ ...base, instructions: 'update src/config.json and README.md' , files: ['README.md'] });
  assert.ok(missed.gaps.some(g => g === 'It never touched or mentioned src/config.json, which the task named.'));

  const net = reviewTask({ ...base, instructions: 'npm install lodash and use it' });
  assert.ok(net.gaps.includes('The task needs the internet, but agent network access was off.'));
  assert.ok(!reviewTask({ ...base, instructions: 'npm install lodash and use it', network: true }).gaps.length);
});

test('reviewTask: plain wording is not mistaken for an admission', () => {
  for (const summary of ['Fixed the failed login test and updated app.js.', 'Renamed 4 files; nothing was blocked.']) {
    // "nothing was blocked" still mentions blocked: we accept that false positive, but "failed" alone never counts.
    const r = reviewTask({ ...base, summary });
    if (/blocked/.test(summary)) assert.strictEqual(r.verdict, 'incomplete');
    else assert.strictEqual(r.verdict, 'ok');
  }
});

test('followUpTask carries the goal, the gaps and the user note, and asks for evidence', () => {
  const t = { ...base, summary: 'I could not run the tests.', review: { verdict: 'incomplete', gaps: ['Its own summary says: "I could not run the tests."'] } };
  const f = followUpTask(t, t.review, 'also update the changelog');
  assert.strictEqual(f.title, 'Follow up: tidy scripts');
  assert.strictEqual(f.followUpOf, 'a1');
  assert.match(f.instructions, /The original instructions were:\n\nclean up the folder/);
  assert.match(f.instructions, /- Its own summary says/);
  assert.match(f.instructions, /The user adds: also update the changelog/);
  assert.match(f.instructions, /Do not claim something works unless a command you ran shows it\./);
  assert.strictEqual(followUpTask({ ...t, title: f.title }).title, 'Follow up: tidy scripts'); // never "Follow up: Follow up:"
});
