// A realistic ended agent task as agents.json keeps it (summary, 30 commands, 50 files, Buddy's check), for the perf
// probes (scripts/perf-probe.mjs, scripts/board-probe). Statuses cycle through every ended state.
function sampleTask(i, now = Date.now()) {
  const id = `a${i + 1}`;
  return {
    id, title: `task number ${i + 1}: tidy the reports folder and fix the totals`, folder: 'D:\\code\\app', status: ['done', 'failed', 'blocked', 'needs-you', 'cancelled'][i % 5],
    startedAt: now - (i + 2) * 600_000, endedAt: now - (i + 1) * 600_000, last: 'Updated the totals and ran the tests.',
    summary: 'Updated src/totals.js so the monthly totals add the refunds, added a test for it, and ran npm test: 214 passed. '.repeat(3),
    filesChanged: 50, files: Array.from({ length: 50 }, (_, k) => `src/module-${k}/file-${k}.js`), backend: 'codex', tier: 'standard', model: '', worktree: null, resolved: '',
    parentId: '', rootId: id, attempt: 1, origin: 'new', note: '', blocker: '', network: false,
    review: { verdict: 'check', gaps: ['It says tests pass, but no test run was recorded.', 'It names src/report.js, which it never changed.'] }, followUpOf: '', snapshot: null, noUndo: false, endpoint: '',
    instructions: 'Tidy the reports folder, fix the monthly totals so refunds count, and run the tests. '.repeat(4), effort: '', context: '',
    commands: Array.from({ length: 30 }, (_, k) => ({ command: `npm test -- --grep case-${k}`, exit: 0 })), endpointLan: false,
  };
}
module.exports = { sampleTask };
