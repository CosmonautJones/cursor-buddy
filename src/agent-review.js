// Buddy's own review of a finished agent task: the agent's word is never enough. reviewTask compares what the
// task asked for (title + instructions) with the evidence the run left behind (status, summary, commands with
// exit codes and test counts, changed files, and for a worktree the real change count from git) and lists the
// gaps. Pure and local: no model turn, no disk, so every finished task gets one at once. followUpTask turns the
// gaps into the instructions for a follow-up run, which the user still approves like any task.
//
// Wording is read clause by clause, so the review stays quiet on ordinary prose: "nothing was skipped", "fixed the
// bug where tests could not run", "added a todo list page" and "the blocked users list" are not admissions.
// test/fixtures/agent-results.json holds realistic agent outputs, true and false positives, that keep it honest.

const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const sentences = s => String(s || '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+|\s+(?=[-*•]\s)/).filter(Boolean);

// ---- reading prose ----

// The part of `text` before `index` that belongs to the same clause.
function clauseBefore(text, index) {
  const before = text.slice(0, index);
  const cut = Math.max(before.search(/[^.,;:!?\n()]*$/), 0);
  return before.slice(cut).replace(/^.*\b(?:but|and|so|because|although|though|while|however)\b/i, '');
}
// A negation close before the match: "nothing was skipped", "without being blocked", "don't edit config.json".
const NEGATION = /\b(?:no|not|nothing|none|never|without|neither|nor|zero|cannot|\w+n['’]t|no need to|instead of)\b/i;
const negated = (text, index) => NEGATION.test(clauseBefore(text, index).split(/\s+/).slice(-6).join(' '));
// The match describes behavior (a bug it fixed, a case it handles), not the agent's own work.
const DESCRIBES = /\b(?:where|when|whenever|if|unless|that|which|whose|so that|bugs?|issues?|errors?|crash\w*|warnings?|messages?|prevent\w*|avoid\w*|handl\w*|detect\w*|show\w*|display\w*|report\w*|return\w*|throw\w*|now)\b/i;
const describes = (text, index) => DESCRIBES.test(clauseBefore(text, index));
// An adjective, not an event: "the skipped tests", "a blocked user", "previously skipped".
const ADJECTIVE = /\b(?:the|a|an|any|all|its|their|previously|currently|formerly|already|un-?|re-?enabled)\s*$/i;

// Ways an agent admits it did not do everything. `own`: said in the first person or as a bare report, so a
// describing clause does not excuse it. `adj`: also used as an adjective, which never counts.
const ADMITS = [
  { re: /\b(?:i|we)(?: still| just| really| also| ultimately)? (?:couldn'?t|could not|can'?t|cannot|was(?:n'?t| not) able|were(?:n'?t| not) able|am unable|was unable|were unable|had to stop|ran out of|gave up)\b/gi, own: true },
  { re: /\b(?:i|we)(?: still| just| also)? (?:did not|didn'?t|have not|haven'?t|had not|hadn'?t) (?:get to|manage|finish|complete|run|test|verify|implement|fix|have (?:time|access)|do|address|handle|update|touch)\b/gi, own: true },
  { re: /^(?:unable to|could not|couldn'?t|cannot|can'?t|did not|didn'?t|not able to|failed to)\b/gi, own: true },
  { re: /\b(?:could ?n[o']t|can ?n[o']t|was not|were not|wasn'?t|weren'?t|is not|isn'?t) (?:be )?(?:run|ran|verified|tested|completed|finished|installed|built|reproduced|resolved|downloaded|reached|executed|confirmed)\b/gi },
  { re: /\b(?:skipped|skipping)\b/gi, adj: true },
  { re: /\bblocked\b(?! (?:users?|lists?|state|status|ips?|domains?|requests?|accounts?|sites?|words?|threads?|calls?|senders?|numbers?|contacts?|emails?|by default))/gi, adj: true },
  { re: /\bnot yet (?:done|finished|implemented|complete|completed|working|wired|hooked|tested|verified|run)\b/gi },
  { re: /\b(?:is|are|was|were|remains?|still) not (?:done|finished|implemented|complete|completed|working|tested|verified)\b|\b(?:isn'?t|aren'?t|wasn'?t|weren'?t) (?:yet )?(?:done|finished|implemented|complete|completed|working|tested|verified)\b/gi },
  { re: /\bstill (?:need(?:s)? to|needs|to do|to be done|failing|fails|failed|broken|missing|todo|unfinished|incomplete|not)\b/gi },
  { re: /\b(?:left|remains?|remaining|outstanding|still) (?:to do|undone|unfinished|incomplete|unimplemented|untested|unverified)\b/gi },
  { re: /\b(?:left|leaving|added|adding|leave|marked|kept)(?: in)?(?: a| an| some| one| two| three| several| \d+)? (?:todos?|to-dos?|fixmes?)\b(?! (?:list|app|items?|pages?|features?|components?|models?|api|endpoints?|screens?|views?))/gi, own: true },
  { re: /\b(?:todos?|to-dos?|fixmes?) (?:remain|remaining|left|still)\b/gi, own: true },
  { re: /\b(?:partially|only partly|partly)\b(?! applied)|\bpartial (?:fix|implementation|solution|success|progress|coverage|results?)\b/gi },
  { re: /\b(?:gave up|giving up|ran out of (?:time|budget|tokens|context)|timed out|stopped early)\b/gi },
];

// The first admission in `text` that is not negated, not an adjective, and (unless `own`) not a description.
function admission(text) {
  for (const s of sentences(text)) {
    for (const { re, own, adj } of ADMITS) {
      re.lastIndex = 0;
      for (let m; (m = re.exec(s));) {
        if (negated(s, m.index)) continue;
        if (adj && ADJECTIVE.test(s.slice(0, m.index))) continue;
        if (!own && describes(s, m.index)) continue;
        return s;
      }
    }
  }
  return '';
}

// A pattern that matches somewhere `text` says it plainly (not negated).
function says(re, text) {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  for (const s of sentences(text)) { g.lastIndex = 0; for (let m; (m = g.exec(s));) if (!negated(s, m.index)) return true; }
  return false;
}

// The summary claims it changed something.
const CLAIMS_CHANGE = /\b(created|added|updated|edited|wrote|written|changed|fixed|renamed|removed|deleted|refactored|implemented|moved|replaced|rewrote|converted|generated)\b/i;
// The summary claims tests or checks pass.
const CLAIMS_TESTS = /\b(all )?(the )?tests? (now )?(pass|passes|passed|are passing|succeed|succeeded|are green)\b|\ball tests\b|\btests? (all )?green\b|\b\d+ (of \d+ )?tests? pass/i;
// The instructions ask for tests or verification.
const ASKS_TESTS = /\b(run|rerun|re-run|make sure|ensure|verify|check|confirm)\b[^.!?\n]{0,40}\btests?\b(?! (folder|directory|dir|data|fixtures?)\b)|\btests? (should |must )?(pass|passing|green)\b|\badd (a |some |unit )?tests?\b|\bwrite (a |some |unit )?tests?\b/i;
// The instructions need the internet.
const ASKS_NETWORK = /\b(curl|wget|invoke-webrequest|invoke-restmethod)\b|\b(npm|pnpm|yarn) (i|install|add)\b|\bpip3? install\b|\bgit (clone|pull|fetch|push)\b|https?:\/\/(?!localhost\b|127\.0\.0\.1\b)|\bdownload(ing)? (\S+ ){0,3}from\b|\b(from|on) the (web|internet)\b|\b(search|look up) (the )?(web|online)\b/i;
// A file the instructions name: something.ext or a path ending in one.
const FILE_NAME = /(?:^|[\s"'`(])((?:[\w.-]+[\\/])*[\w-][\w.-]*\.(?:js|mjs|cjs|ts|tsx|jsx|json|ps1|psm1|py|md|txt|csv|html|css|yml|yaml|toml|xml|bat|cmd|sh|cs|java|go|rs|rb|php|sql|ini|cfg))\b/gi;
// Library names that look like files: "use Node.js", "a Next.js page".
const NOT_A_FILE = /^(node|next|nuxt|vue|react|express|three|d3|chart|moment|day|socket\.io|ember|backbone|angular|nest|solid|alpine|p5|pixi|babylon|leaflet|highlight|marked|lodash|underscore|jquery|knockout|electron|deno|bun|svelte|preact|tailwind|anime|video|ml5|tf|brain|math|immutable|rx|hammer)\.js$/i;

// ---- reading commands ----

// One shell segment -> its program words, without env assignments and launchers (npx, cross-env, bundle exec...).
function programOf(seg) {
  let s = seg.trim().replace(/^[({\s]+/, '');
  for (let prev; prev !== s;) {
    prev = s;
    s = s.replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+|\$env:\w+\s*=\s*\S+\s+|set -\w+ \w+\s*|(?:npx|bunx|cross-env|pnpm (?:exec|dlx)|yarn (?:exec|dlx)|bundle exec|poetry run|uv run|pipenv run|dotenv --|env)\s+)/i, '');
  }
  return s;
}
// A command that runs tests, in the shells and tools an agent uses: the runner must be the program, so reading
// jest.config.js or installing vitest is not a test run.
const TEST_PROGRAM = /^(?:(?:npm|pnpm|yarn|bun) (?:run )?test(?::\S+)?\b|npm t\b|(?:pnpm|yarn) (?:run )?test\b|bun test\b|node (?:\S+ )*--test\b|(?:\.\/|node_modules\/\.bin\/)?(?:jest|vitest|mocha|ava|tap|karma|playwright test|cypress run)\b|(?:python3?|py) -m (?:pytest|unittest)\b|py\.?test\b|cargo (?:test|nextest)\b|go test\b|dotnet test\b|invoke-pester\b|(?:mvn|\.\/mvnw)(?: \S+)* (?:test|verify)\b|(?:gradle|\.\/gradlew|gradlew)(?: \S+)* (?:test|check)\b|(?:vendor\/bin\/)?(?:phpunit|pest)\b|(?:bin\/)?rspec\b|rake (?:test|spec)\b|deno test\b|ctest\b|tox\b|nox\b|make (?:test|check)\b|swift test\b|mix test\b)/i;
const segments = cmd => String(cmd || '').split(/&&|\|\||;|\r?\n/).map(s => s.split(/(?<!\|)\|(?!\|)/)[0]);
const isTestCommand = cmd => segments(cmd).some(seg => TEST_PROGRAM.test(programOf(seg)));
// Kept for callers that only need a quick pattern; isTestCommand is the precise check.
const TEST_CMD = /\b(npm (run )?test|npm t\b|yarn test|pnpm test|node --test|jest|vitest|mocha|pytest|python -m (pytest|unittest)|cargo test|go test|dotnet test|invoke-pester|mvn test|gradle test|phpunit|rspec)\b/i;

// A test command whose exit code cannot show the tests passed: its failure is swallowed or piped away.
function masked(cmd) {
  const c = String(cmd || '');
  if (/\|\|\s*(true|:|exit 0|echo\b|\$null|write-\w+)/i.test(c) || /;\s*(exit 0|true)\s*$/i.test(c)) return 'its failure is swallowed (|| true)';
  if (/--passWithNoTests\b|--pass-with-no-tests\b|--no-fail-on-empty\b|-ErrorAction\s+SilentlyContinue/i.test(c)) return 'it is told to pass with no tests';
  const piped = String(c).split(/&&|\|\||;|\r?\n/).some(seg => /(?<!\|)\|(?!\|)/.test(seg) && TEST_PROGRAM.test(programOf(seg)));
  if (piped && !/pipefail/i.test(c)) return 'its output is piped, so the exit code is the last command\'s';
  return '';
}
// A test command that selects only some tests: those that match a name or a file.
const FILTER = /(?:^|\s)(?:--grep|-g|--test-name-pattern|--testNamePattern|-t|-k|--filter|-run|--only|--test-only|--testPathPattern|--spec|-FullNameFilter|-TagFilter)(?:[=\s]|$)/;

// Test counts from a runner's output tail -> { total, failed } or null when the output shows none.
// node:test, jest, vitest, mocha, pytest, go, cargo, dotnet, Pester, PHPUnit and RSpec.
function testCounts(output) {
  const o = String(output || '').replace(/\x1b\[[0-9;]*m/g, '');
  if (!o.trim()) return null;
  const last = (re, s = o) => { let v = null; for (const m of s.matchAll(re)) v = m; return v; };
  const n = (m, i = 1) => (m ? Number(m[i]) || 0 : 0);
  let m;
  // node:test (TAP and spec reporters)
  if ((m = last(/^(?:#|ℹ) tests (\d+)$/gm))) return { total: n(m), failed: n(last(/^(?:#|ℹ) fail (\d+)$/gm)) };
  // jest:  Tests:  1 failed, 2 skipped, 5 passed, 8 total
  if ((m = last(/^Tests:\s+(.*\d+ total.*)$/gm))) {
    const line = m[1], pick = w => n(new RegExp(`(\\d+) ${w}`).exec(line));
    return { total: pick('total') - pick('skipped') - pick('todo'), failed: pick('failed') };
  }
  // vitest:  Tests  2 failed | 10 passed (12)
  if ((m = last(/^\s*Tests\s+(.*)\((\d+)\)\s*$/gm))) {
    const line = m[1], pick = w => n(new RegExp(`(\\d+) ${w}`).exec(line));
    return { total: n(m, 2) - pick('skipped') - pick('todo'), failed: pick('failed') };
  }
  if (/No tests? (?:files? )?found|No test files found|No tests found, exiting|No tests? (?:is|are) available|No tests executed|no tests ran|collected 0 items|\brunning 0 tests\b|\b0 examples\b|Tests Passed: 0, Failed: 0/i.test(o)
    && !/\b[1-9]\d* (?:passed|passing)\b/.test(o)) return { total: 0, failed: 0 };
  // mocha:  5 passing / 1 failing
  if ((m = last(/^\s*(\d+) passing\b/gm))) return { total: n(m) + n(last(/^\s*(\d+) failing\b/gm)), failed: n(last(/^\s*(\d+) failing\b/gm)) };
  // pytest:  ==== 1 failed, 4 passed in 0.12s ====
  if ((m = last(/^=+ (.*\bin [\d.]+s(?: \([^)]*\))?) =+$/gm))) {
    const line = m[1], pick = w => n(new RegExp(`(\\d+) ${w}`).exec(line));
    return { total: pick('passed') + pick('failed') + pick('errors?'), failed: pick('failed') + pick('errors?') };
  }
  // cargo:  test result: ok. 3 passed; 0 failed; (one per test binary)
  const cargo = [...o.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed/g)];
  if (cargo.length) return cargo.reduce((a, c) => ({ total: a.total + n(c) + n(c, 2), failed: a.failed + n(c, 2) }), { total: 0, failed: 0 });
  // dotnet:  Passed!  - Failed: 0, Passed: 12, Skipped: 0, Total: 12
  if ((m = last(/Failed:\s+(\d+), Passed:\s+(\d+), Skipped:\s+(\d+), Total:\s+(\d+)/g))) return { total: n(m, 4) - n(m, 3), failed: n(m) };
  // Pester 5:  Tests Passed: 3, Failed: 1, Skipped: 0
  if ((m = last(/Tests Passed: (\d+), Failed: (\d+)/g))) return { total: n(m) + n(m, 2), failed: n(m, 2) };
  // PHPUnit:  OK (12 tests, 30 assertions) / Tests: 12, Assertions: 30, Failures: 2.
  if ((m = last(/OK \((\d+) tests?/g))) return { total: n(m), failed: 0 };
  if ((m = last(/Tests: (\d+), Assertions: \d+(?:, Errors: (\d+))?(?:, Failures: (\d+))?/g))) return { total: n(m), failed: n(m, 2) + n(m, 3) };
  // RSpec:  12 examples, 1 failure
  if ((m = last(/(\d+) examples?, (\d+) failures?/g))) return { total: n(m), failed: n(m, 2) };
  // go test: ok / FAIL per package; [no test files] or [no tests to run] counts nothing
  const pkgs = [...o.matchAll(/^(ok|FAIL|\?)\s+\S+.*$/gm)];
  if (pkgs.length) {
    const ran = pkgs.filter(p => !/\[no test files\]|\[no tests to run\]/.test(p[0]));
    return { total: ran.length ? Math.max(ran.length, (o.match(/^\s*--- (PASS|FAIL)/gm) || []).length) : 0, failed: pkgs.filter(p => p[1] === 'FAIL').length + (o.match(/^\s*--- FAIL/gm) || []).length };
  }
  return null;
}

// A command whose exit 1 means "no match" or "differs", not a failure.
const SEARCH_EXIT = /^(?:grep|egrep|fgrep|rg|ag|findstr|select-string|sls|diff|cmp|fc|test|\[|git diff|git grep|which|where|command -v|get-command)\b/i;

// ---- the review ----

// The evidence a test run gives: { state: 'pass' | 'fail' | 'empty' | 'masked' | 'unknown' | 'filtered', text }.
function testEvidence(c) {
  const cmd = clip(c.command, 60), counts = c.tests && typeof c.tests.total === 'number' ? c.tests : null;
  if (counts && counts.failed > 0) return { state: 'fail', text: `The last test run had ${counts.failed} failing test${counts.failed === 1 ? '' : 's'}: ${cmd}.` };
  if (c.exit != null && c.exit !== 0) return { state: 'fail', text: `The last test run failed: ${cmd} exited with ${c.exit}.` };
  if (counts && counts.total === 0) return { state: 'empty', text: `The last test run ran no tests (${cmd}), so it proves nothing.` };
  if (c.exit == null) return { state: 'unknown', text: `The result of its last test run (${cmd}) was not recorded.` };
  const why = masked(c.command);
  if (why && !counts) return { state: 'masked', text: `Its last test run can't show the tests passed: ${why} (${cmd}).` };
  if (!counts && FILTER.test(c.command)) return { state: 'filtered', text: `Its last test run was filtered (${cmd}) and its output doesn't show how many tests ran.` };
  return { state: 'pass', text: counts ? `tests ran: ${clip(c.command, 40)} (${counts.total} passed)` : `tests ran: ${clip(c.command, 40)}` };
}

// t: the task (title, instructions, status, summary, last, files, filesChanged, commands [{command, exit, tests?}],
// network). opts.changed: git's count of changed files in the task's worktree when there is one (better evidence
// than events).
// -> { verdict: 'ok' | 'check' | 'incomplete', gaps: [string], checked: [string] }
// 'incomplete': the task failed or its summary admits work is missing. 'check': a claim is not backed by evidence.
function reviewTask(t, { changed = null } = {}) {
  const gaps = [], checked = [];
  let incomplete = false;
  const instructions = `${t.title || ''}\n${t.instructions || ''}`;
  const summary = String(t.summary || '');
  const commands = Array.isArray(t.commands) ? t.commands.filter(c => c && typeof c.command === 'string') : [];
  const tests = commands.filter(c => isTestCommand(c.command));
  const files = Array.isArray(t.files) ? t.files : [];
  const changedCount = changed != null ? changed : Number(t.filesChanged) || 0;

  if (t.status === 'failed') { incomplete = true; gaps.push(`It stopped before finishing: ${clip(t.last || 'no reason given', 120)}.`); }
  if (!summary.trim()) gaps.push('It gave no summary of what it did.');
  const admitted = admission(summary);
  if (admitted) { incomplete = true; gaps.push(`Its own summary says: "${clip(admitted, 160)}"`); }

  const claimsChange = says(CLAIMS_CHANGE, summary);
  if (changed === 0 && claimsChange) gaps.push('It says it changed things, but git shows no changes in its worktree.');
  else if (claimsChange && changedCount === 0 && !commands.length) gaps.push('It says it changed things, but no file changes or commands were recorded.');
  else if (changedCount || commands.length) checked.push(changedCount ? `${changedCount} file${changedCount === 1 ? '' : 's'} changed` : `${commands.length} command${commands.length === 1 ? '' : 's'} ran`);

  const lastTest = tests[tests.length - 1];
  const ev = lastTest ? testEvidence(lastTest) : null;
  const claimsTests = says(CLAIMS_TESTS, summary), asksTests = says(ASKS_TESTS, instructions);
  if (ev && ev.state === 'pass') checked.push(ev.text);
  else if (ev && (ev.state === 'fail' || ev.state === 'empty' || claimsTests || asksTests)) gaps.push(ev.text);
  if (!lastTest && claimsTests) gaps.push('It says tests pass, but it never ran a test command.');
  else if (!lastTest && asksTests) gaps.push('You asked for tests, but it never ran any.');

  const lastCmd = commands[commands.length - 1];
  if (lastCmd && lastCmd !== lastTest && lastCmd.exit != null && lastCmd.exit !== 0 && !(lastCmd.exit === 1 && SEARCH_EXIT.test(programOf(segments(lastCmd.command).pop() || ''))))
    gaps.push(`Its last command failed: ${clip(lastCmd.command, 60)} exited with ${lastCmd.exit}.`);

  if (!t.network && says(ASKS_NETWORK, instructions)) gaps.push('The task needs the internet, but agent network access was off.');

  // Files the instructions name (and don't rule out) that the run never touched, ran or mentioned.
  const seen = `${files.join('\n')}\n${commands.map(c => c.command).join('\n')}\n${summary}`.toLowerCase().replace(/\\/g, '/');
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const named = [...new Set([...instructions.matchAll(FILE_NAME)].filter(m => !negated(instructions, m.index + m[0].indexOf(m[1]))).map(m => m[1]))]
    .filter(f => !NOT_A_FILE.test(f));
  const missed = named.filter(f => !new RegExp(`(?:^|[^\\w.-])${esc(f.toLowerCase().replace(/\\/g, '/').split('/').pop())}(?![\\w-])`).test(seen));
  if (missed.length) gaps.push(`It never touched or mentioned ${missed.slice(0, 3).join(', ')}${missed.length > 3 ? ` and ${missed.length - 3} more` : ''}, which the task named.`);

  const verdict = incomplete ? 'incomplete' : gaps.length ? 'check' : 'ok';
  return { verdict, gaps: gaps.slice(0, 5), checked };
}

// One line for speech: what Buddy concluded, and what to say next.
function reviewSpeech(t, review) {
  if (!review || review.verdict === 'ok') return '';
  const lead = review.verdict === 'incomplete' ? "It isn't finished." : "I'm not convinced yet.";
  return `${lead} ${review.gaps[0] || ''} Say "follow up" and I'll send it back.`.replace(/\s+/g, ' ').trim();
}

// The part of a follow-up that comes from the review: the gaps and a demand for evidence. Added to the original
// instructions by followUpSpec (src/agents.js), which also rechecks folder and network for the new attempt.
function reviewNote(review) {
  const gaps = (review?.gaps || []).map(g => `- ${g}`);
  return [
    ...(gaps.length ? ["Buddy's review of the earlier attempt found these gaps:", ...gaps, ''] : []),
    'Check the current state of the folder first, finish what is missing, and verify it: run the relevant tests or commands and keep their real results.',
    'In your summary say what you checked and what still does not work. Do not claim something works unless a command you ran shows it.',
  ].join('\n');
}

// A follow-up run: the original goal, what the review found, and a demand for evidence. Same folder, same
// network setting and tier as the original: a follow-up never asks for more access than the task had.
function followUpTask(t, review = t.review, note = '') {
  const gaps = (review?.gaps || []).map(g => `- ${g}`);
  const instructions = [
    `This is a follow-up to an earlier run of the task "${t.title}". The original instructions were:`,
    '',
    String(t.instructions || '').trim() || '(none recorded)',
    '',
    t.summary ? `The earlier run reported: ${clip(t.summary, 600)}` : 'The earlier run gave no summary.',
    '',
    ...(gaps.length ? ['A review of that run found these gaps:', ...gaps, ''] : []),
    ...(note ? [`The user adds: ${clip(note, 600)}`, ''] : []),
    'Check the current state of the folder first, finish what is missing, and verify it: run the relevant tests or commands and keep their real results.',
    'In your summary say what you checked and what still does not work. Do not claim something works unless a command you ran shows it.',
  ].join('\n');
  return { title: clip(`Follow up: ${String(t.title || '').replace(/^Follow up: /, '')}`, 80), instructions, followUpOf: t.id };
}

module.exports = { reviewTask, reviewSpeech, reviewNote, followUpTask, isTestCommand, testCounts, admission, TEST_CMD };
