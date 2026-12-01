// Buddy's own review of a finished agent task: the agent's word is never enough. reviewTask compares what the
// task asked for (title + instructions) with the evidence the run left behind (status, summary, commands with
// exit codes, changed files, and for a worktree the real change count from git) and lists the gaps. Pure and
// local: no model turn, no disk, so every finished task gets one at once. followUpTask turns the gaps into the
// instructions for a follow-up run, which the user still approves like any task.

const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const sentences = s => String(s || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).filter(Boolean);

// A command that runs tests, in the shells and tools an agent on Windows uses.
const TEST_CMD = /\b(npm (run )?test|npm t\b|yarn test|pnpm test|node --test|jest|vitest|mocha|pytest|python -m (pytest|unittest)|cargo test|go test|dotnet test|invoke-pester|mvn test|gradle test|phpunit|rspec)\b/i;
// The summary admits it did not do everything.
const ADMITS = /\b(couldn'?t|could not|can'?t|cannot|unable|wasn'?t able|was not able|not able to|skipped|skipping|blocked|did not (finish|complete|run)|didn'?t (finish|complete|run)|not (yet )?(done|finished|implemented|complete)|still (need|needs|to do|failing)|left (to do|undone|as is)|todo|partially|partial|gave up|ran out of)\b/i;
// The summary claims it changed something.
const CLAIMS_CHANGE = /\b(created|added|updated|edited|wrote|written|changed|fixed|renamed|removed|deleted|refactored|implemented|moved|replaced|rewrote|converted|generated)\b/i;
// The summary claims tests or checks pass.
const CLAIMS_TESTS = /\b(all )?(the )?tests? (now )?(pass|passes|passed|are passing|succeed|succeeded|are green)\b|\ball tests\b|\btests? (all )?green\b/i;
// The instructions ask for tests or verification.
const ASKS_TESTS = /\b(run|rerun|re-run|make sure|ensure|verify|check|confirm)\b[^.!?\n]{0,40}\btests?\b|\btests? (should |must )?(pass|passing|green)\b|\badd (a |some |unit )?tests?\b|\bwrite (a |some |unit )?tests?\b/i;
// The instructions need the internet.
const ASKS_NETWORK = /\b(download|fetch|curl|wget|invoke-webrequest|npm (i|install|add)|pip install|git (clone|pull|push)|https?:\/\/|api call|from the (web|internet))\b/i;
// A file the instructions name: something.ext or a path ending in one.
const FILE_NAME = /(?:^|[\s"'`(])((?:[\w.-]+[\\/])*[\w-][\w.-]*\.(?:js|mjs|cjs|ts|tsx|jsx|json|ps1|psm1|py|md|txt|csv|html|css|yml|yaml|toml|xml|bat|cmd|sh|cs|java|go|rs|rb|php|sql|ini|cfg))\b/gi;

// t: the task (title, instructions, status, summary, last, files, filesChanged, commands [{command, exit}], network).
// opts.changed: git's count of changed files in the task's worktree when there is one (better evidence than events).
// -> { verdict: 'ok' | 'check' | 'incomplete', gaps: [string], checked: [string] }
// 'incomplete': the task failed or its summary admits work is missing. 'check': a claim is not backed by evidence.
function reviewTask(t, { changed = null } = {}) {
  const gaps = [], checked = [];
  let incomplete = false;
  const instructions = `${t.title || ''}\n${t.instructions || ''}`;
  const summary = String(t.summary || '');
  const commands = Array.isArray(t.commands) ? t.commands : [];
  const tests = commands.filter(c => TEST_CMD.test(c.command || ''));
  const files = Array.isArray(t.files) ? t.files : [];
  const changedCount = changed != null ? changed : Number(t.filesChanged) || 0;

  if (t.status === 'failed') { incomplete = true; gaps.push(`It stopped before finishing: ${clip(t.last || 'no reason given', 120)}.`); }
  if (!summary.trim()) gaps.push('It gave no summary of what it did.');
  const admitted = sentences(summary).filter(s => ADMITS.test(s));
  if (admitted.length) { incomplete = true; gaps.push(`Its own summary says: "${clip(admitted[0], 160)}"`); }

  if (changed === 0 && CLAIMS_CHANGE.test(summary)) gaps.push('It says it changed things, but git shows no changes in its worktree.');
  else if (CLAIMS_CHANGE.test(summary) && changedCount === 0 && !commands.length) gaps.push('It says it changed things, but no file changes or commands were recorded.');
  else if (changedCount || commands.length) checked.push(changedCount ? `${changedCount} file${changedCount === 1 ? '' : 's'} changed` : `${commands.length} command${commands.length === 1 ? '' : 's'} ran`);

  const lastTest = tests[tests.length - 1];
  if (lastTest && lastTest.exit != null && lastTest.exit !== 0) gaps.push(`The last test run failed: ${clip(lastTest.command, 60)} exited with ${lastTest.exit}.`);
  else if (lastTest && lastTest.exit === 0) checked.push(`tests ran: ${clip(lastTest.command, 40)}`);
  if (!lastTest && CLAIMS_TESTS.test(summary)) gaps.push('It says tests pass, but it never ran a test command.');
  else if (!lastTest && ASKS_TESTS.test(instructions)) gaps.push('You asked for tests, but it never ran any.');

  const lastCmd = commands[commands.length - 1];
  if (lastCmd && lastCmd !== lastTest && lastCmd.exit != null && lastCmd.exit !== 0) gaps.push(`Its last command failed: ${clip(lastCmd.command, 60)} exited with ${lastCmd.exit}.`);

  if (!t.network && ASKS_NETWORK.test(instructions)) gaps.push('The task needs the internet, but agent network access was off.');

  // Files the instructions name that the run never touched, ran or mentioned.
  const seen = `${files.join('\n')}\n${commands.map(c => c.command).join('\n')}\n${summary}`.toLowerCase().replace(/\\/g, '/');
  const named = [...new Set([...instructions.matchAll(FILE_NAME)].map(m => m[1]))];
  const missed = named.filter(f => !seen.includes(f.toLowerCase().replace(/\\/g, '/').split('/').pop()));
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

module.exports = { reviewTask, reviewSpeech, reviewNote, followUpTask, TEST_CMD };
