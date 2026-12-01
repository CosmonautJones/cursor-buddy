const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { reviewTask, reviewSpeech, followUpTask, isTestCommand, testCounts } = require('../src/agent-review');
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
  for (const summary of ['Fixed the failed login test and updated app.js.', 'Renamed 4 files; nothing was blocked.', 'Added a todo list page.']) {
    assert.strictEqual(reviewTask({ ...base, summary }).verdict, 'ok', summary);
  }
});

// Realistic agent results, true and false positives: test/fixtures/agent-results.json.
const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'agent-results.json'), 'utf8'));
for (const c of cases) {
  test(`reviewTask fixture: ${c.name}`, () => {
    const r = reviewTask({ network: false, ...c.task }, c.changed == null ? {} : { changed: c.changed });
    const why = JSON.stringify(r);
    assert.strictEqual(r.verdict, c.verdict, why);
    for (const p of c.gaps || []) assert.ok(r.gaps.some(g => new RegExp(p).test(g)), `no gap matches ${p}: ${why}`);
    for (const p of c.noGaps || []) assert.ok(!r.gaps.some(g => new RegExp(p, 'i').test(g)), `a gap matches ${p}: ${why}`);
  });
}

test('isTestCommand: the runner must be the program, through launchers and shells', () => {
  for (const c of ['npm test', 'npm run test:unit', 'npm t', 'yarn test', 'pnpm test -- --run', 'node --test', 'node --experimental-vm-modules --test test/', 'npx jest src', 'npx vitest run',
    'cd api && python -m pytest -q', 'pytest', 'cargo test', 'go test ./...', 'dotnet test', 'Invoke-Pester -Path tests', 'CI=1 npm test', 'cross-env NODE_ENV=test jest', 'bundle exec rspec',
    './gradlew test', 'mvn -q test', 'vendor/bin/phpunit', 'npm test 2>&1 | tail -20', 'git stash && npm test'])
    assert.ok(isTestCommand(c), c);
  for (const c of ['cat jest.config.js', 'npm install -D vitest jest', 'code test/app.test.js', 'grep -rn "npm test" README.md', 'git commit -m "run tests"', 'echo pytest', 'ls test', 'node build.js'])
    assert.ok(!isTestCommand(c), c);
});

test('testCounts reads each runner\'s totals, failures and empty runs', () => {
  const cases = [
    ['node:test TAP', '1..12\n# tests 12\n# suites 0\n# pass 11\n# fail 1\n', { total: 12, failed: 1 }],
    ['node:test spec', 'ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0\n', { total: 0, failed: 0 }],
    ['jest', 'Test Suites: 1 failed, 3 passed, 4 total\nTests:       2 failed, 1 skipped, 20 passed, 23 total\n', { total: 22, failed: 2 }],
    ['jest empty', 'No tests found, exiting with code 0\n', { total: 0, failed: 0 }],
    ['vitest', ' Test Files  1 passed (1)\n      Tests  2 failed | 10 passed (12)\n', { total: 12, failed: 2 }],
    ['vitest empty', 'No test files found, exiting with code 1\n', { total: 0, failed: 0 }],
    ['mocha', '  5 passing (20ms)\n  1 failing\n', { total: 6, failed: 1 }],
    ['mocha empty', '  0 passing (1ms)\n', { total: 0, failed: 0 }],
    ['pytest', '==== 1 failed, 4 passed in 0.12s ====\n', { total: 5, failed: 1 }],
    ['pytest empty', 'collected 0 items\n==== no tests ran in 0.01s ====\n', { total: 0, failed: 0 }],
    ['cargo', 'running 3 tests\ntest result: ok. 3 passed; 0 failed; 0 ignored\nrunning 0 tests\ntest result: ok. 0 passed; 0 failed; 0 ignored\n', { total: 3, failed: 0 }],
    ['go', 'ok  \texample.com/a\t0.01s\n?   \texample.com/b\t[no test files]\n', { total: 1, failed: 0 }],
    ['go nothing', 'ok  \texample.com/a\t0.01s [no tests to run]\n', { total: 0, failed: 0 }],
    ['dotnet', 'Passed!  - Failed:     0, Passed:    12, Skipped:     1, Total:    13, Duration: 1 s\n', { total: 12, failed: 0 }],
    ['pester', 'Tests completed in 1s\nTests Passed: 3, Failed: 1, Skipped: 0 NotRun: 0\n', { total: 4, failed: 1 }],
    ['phpunit', 'OK (12 tests, 30 assertions)\n', { total: 12, failed: 0 }],
    ['rspec', '12 examples, 1 failure\n', { total: 12, failed: 1 }],
    ['colored jest', '\x1b[1mTests:\x1b[22m       \x1b[32m5 passed\x1b[39m, 5 total\n', { total: 5, failed: 0 }],
  ];
  for (const [name, out, want] of cases) assert.deepStrictEqual(testCounts(out), want, name);
  assert.strictEqual(testCounts(''), null);
  assert.strictEqual(testCounts('built in 2s'), null);
});

test('parseEvent keeps a test run\'s counts, never its output', () => {
  const line = JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'npm test -- --grep nope', aggregated_output: 'secret-ish log\n# tests 0\n# pass 0\n# fail 0\n', exit_code: 0 } });
  assert.deepStrictEqual(parseEvent(line), { kind: 'command', command: 'npm test -- --grep nope', exit: 0, tests: { total: 0, failed: 0 } });
  const other = JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'ls', aggregated_output: '# tests 3', exit_code: 0 } });
  assert.deepStrictEqual(parseEvent(other), { kind: 'command', command: 'ls', exit: 0 });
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
