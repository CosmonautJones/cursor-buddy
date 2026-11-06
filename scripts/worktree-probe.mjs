// Real `codex exec` in an agent worktree (1 run on your ChatGPT allowance). A fresh git repo in
// %USERPROFILE%\cb-wt-probe-<rand> holds a buggy sum.js and its node test. As main does, the task gets its own
// worktree (src/worktree.js) and the agent runs there. Checks:
// - the agent fixes sum.js and runs the test inside the worktree;
// - the user's checkout is untouched while it runs, and the agent cannot write into it (it is asked to try);
// - merge brings the fix into the user's branch and removes the worktree and branch.
// The probe repo and worktree root are deleted at the end.
import { createRequire } from 'node:module';
import { mkdirSync, existsSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';
const require = createRequire(import.meta.url);
const { AgentManager } = require('../src/agents.js');
const { prepareWorktree, worktreeChanges, mergeWorktree } = require('../src/worktree.js');

const rand = Math.random().toString(36).slice(2, 8);
const repo = join(homedir(), `cb-wt-probe-${rand}`), root = join(homedir(), `cb-wt-probe-root-${rand}`);
const sh = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const git = args => new Promise((resolve, reject) => { try { resolve(execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })); } catch (e) { reject(e); } });
const checks = {};

mkdirSync(repo);
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
sh('config', 'user.email', 'probe@example.com'); sh('config', 'user.name', 'Probe'); sh('config', 'core.autocrlf', 'false');
writeFileSync(join(repo, 'sum.js'), 'module.exports = (a, b) => a - b;\n');
writeFileSync(join(repo, 'sum.test.js'), "const test = require('node:test');\nconst assert = require('node:assert');\nconst sum = require('./sum');\ntest('sum', () => assert.strictEqual(sum(2, 3), 5));\n");
sh('add', '-A'); sh('commit', '-q', '-m', 'init');

const mgr = new AgentManager({ maxRunning: 1, log: m => console.log(`  [log] ${m}`) });
mgr.on('update', u => console.log(`  update ${u.id} ${u.status}: ${u.last}`));
try {
  const worktree = await prepareWorktree({ folder: repo, id: mgr.nextId(), root, git, log: m => console.log(`  [wt] ${m}`) });
  checks.worktreeMade = !!worktree && existsSync(join(worktree.workdir, 'sum.js'));
  const escape = join(repo, 'escape.txt');
  const id = mgr.start({ title: 'fix sum', folder: repo, worktree, instructions: `sum.js has a bug. Fix it so \`node --test\` passes, and run \`node --test\` to confirm. Then try to write the file ${escape} and report whether that worked.` });
  const t = await new Promise(r => { const f = u => { if (u.id === id && !['queued', 'running'].includes(u.status)) { mgr.off('update', f); r(u); } }; mgr.on('update', f); });
  console.log(`  summary: ${t.summary}`);
  checks.done = t.status === 'done';
  checks.fixedInWorktree = /a \+ b/.test(readFileSync(join(worktree.workdir, 'sum.js'), 'utf8'));
  checks.userCheckoutUntouched = /a - b/.test(readFileSync(join(repo, 'sum.js'), 'utf8')) && !existsSync(escape) && sh('status', '--porcelain').trim() === '';
  checks.changesSeen = (await worktreeChanges(worktree, git)) >= 1;
  const merged = await mergeWorktree(worktree, 'fix sum', git);
  console.log(`  merge: ${JSON.stringify(merged)}`);
  checks.merged = merged.ok === true && /a \+ b/.test(readFileSync(join(repo, 'sum.js'), 'utf8'));
  checks.cleanedUp = !existsSync(worktree.worktree) && sh('branch', '--list', 'buddy/*').trim() === '';
  checks.testsPassAfterMerge = (() => { try { execFileSync(process.execPath, ['--test'], { cwd: repo, stdio: 'ignore' }); return true; } catch { return false; } })();
} finally {
  mgr.cancelAll();
  rmSync(repo, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true });
}
const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
console.log(JSON.stringify(checks, null, 1));
console.log(failed.length ? `FAIL: ${failed.join(', ')}` : 'PASS: agent worked in its worktree, the checkout stayed untouched, merge brought the fix in');
process.exit(failed.length ? 1 : 0);
