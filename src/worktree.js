// Agent worktrees: when the work folder is in a git repo, each agent task runs in its own git worktree on a new
// branch (buddy/<id>-<stamp>) under `root`, so parallel agents never write into the user's checkout or into each
// other. The agent's changes stay uncommitted in the worktree (so "review the agent's changes" reads them with a
// plain git diff) until the user says merge or discard. Outside git (or a repo with no commit yet) the task runs in
// the folder itself, as before.
//
// Every function takes `git(args)` -> Promise<stdout> (rejects on a non-zero exit), so tests run real git in a
// temp repo. fs is used for the node_modules link only.
const path = require('node:path');
const fs = require('node:fs');

// The worktree for task `id` of the repo holding `folder`, or null (not a git repo, no commit yet, or git failed:
// the reason goes to log). `workdir` is the same subfolder of the worktree as `folder` is of the repo.
async function prepareWorktree({ folder, id, root, git, log = () => {}, now = Date.now() }) {
  const at = (cwd, ...args) => git(['-C', cwd, ...args]);
  let repo;
  try { repo = path.normalize((await at(folder, 'rev-parse', '--show-toplevel')).trim()); } catch { return null; }
  let base;
  try { base = (await at(repo, 'rev-parse', '--verify', 'HEAD')).trim(); } catch { log(`worktree: ${repo} has no commit yet, running in place`); return null; }
  const branch = `buddy/${id}-${now.toString(36)}`;
  const worktree = path.join(root, `${path.basename(repo)}-${id}-${now.toString(36)}`);
  try {
    fs.mkdirSync(root, { recursive: true });
    await at(repo, 'worktree', 'add', '-b', branch, worktree, base);
  } catch (err) { log(`worktree: add failed: ${String(err.message || err).split('\n')[0]}`); return null; }
  // git's own answer for the subfolder: a path.relative of the two would break when they are spelled differently
  // (an 8.3 short name like RUNNER~1, a symlink, another drive-letter case).
  const rel = (await at(folder, 'rev-parse', '--show-prefix').catch(() => '')).trim().replace(/\/+$/, '');
  const workdir = rel && !rel.startsWith('..') ? path.join(worktree, ...rel.split('/')) : worktree;
  await linkNodeModules({ repo, worktree, git, log });
  return { repo, worktree, workdir, branch, base };
}

// A fresh worktree has no node_modules, so an agent couldn't run the project's tests. When the repo has one and
// git ignores it, the worktree gets a junction to it (no admin rights needed). Ignored, so `git add -A` never
// takes it in; removeWorktree unlinks it before git deletes the folder, so the repo's own copy is never touched.
async function linkNodeModules({ repo, worktree, git, log }) {
  const src = path.join(repo, 'node_modules'), dst = path.join(worktree, 'node_modules');
  try {
    if (!fs.statSync(src).isDirectory() || fs.existsSync(dst)) return;
    await git(['-C', worktree, 'check-ignore', '-q', 'node_modules/']); // the slash: a folder, so 'node_modules/' rules match
    fs.symlinkSync(src, dst, 'junction');
  } catch { log('worktree: node_modules not linked'); }
}

// The node_modules link is never the agent's change. A folder rule like 'node_modules/' ignores a Windows
// junction but never a POSIX symlink (git sees a file), so it is left out of the count by name and unstaged before
// the commit; it is never committed into the user's repo. (An exclude pathspec can't do this: git add fails when a
// pathspec names an ignored path, as the junction is on Windows.)
const LINK = 'node_modules';
const isLink = p => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const isLinkLine = l => /^\?\? "?node_modules\/?"?$/.test(l);

// How many paths the agent changed in its worktree (tracked and new), or 0 when the worktree is gone.
async function worktreeChanges(wt, git) {
  try { return (await git(['-C', wt.worktree, 'status', '--porcelain'])).split('\n').filter(l => l && !isLinkLine(l)).length; } catch { return 0; }
}

// Removes the worktree and its branch. The node_modules junction goes first (unlinking a junction never follows
// it). Each step is best effort: a half-removed worktree still ends with `worktree prune`.
async function removeWorktree(wt, git) {
  const link = path.join(wt.worktree, 'node_modules');
  try { if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link); } catch {}
  await git(['-C', wt.repo, 'worktree', 'remove', '--force', wt.worktree]).catch(() => {});
  await git(['-C', wt.repo, 'worktree', 'prune']).catch(() => {});
  await git(['-C', wt.repo, 'branch', '-D', wt.branch]).catch(() => {});
}

// Merge: commit the agent's changes on its branch, then merge that branch into whatever the user has checked
// out. Refused when the user's checkout has uncommitted changes to tracked files (their work is never mixed into
// a merge); a conflict is aborted, which leaves their checkout exactly as it was and keeps the branch.
// Returns { ok: true, files } | { error: 'nothing' | 'dirty' | 'conflict' | 'failed', detail? }.
async function mergeWorktree(wt, title, git) {
  const at = (cwd, ...args) => git(['-C', cwd, ...args]);
  const files = await worktreeChanges(wt, git);
  if (!files) return { error: 'nothing' };
  try {
    if ((await at(wt.repo, 'status', '--porcelain', '--untracked-files=no')).trim()) return { error: 'dirty' };
    await at(wt.worktree, 'add', '-A');
    if (isLink(path.join(wt.worktree, LINK))) await at(wt.worktree, 'rm', '-r', '--cached', '-q', '--ignore-unmatch', '--', LINK);
    await at(wt.worktree, 'commit', '-q', '--no-verify', '-m', `Buddy agent: ${title}`);
  } catch (err) { return { error: 'failed', detail: String(err.message || err).split('\n')[0] }; }
  try { await at(wt.repo, 'merge', '--no-ff', '--no-edit', '-m', `Merge Buddy agent: ${title}`, wt.branch); }
  catch (err) {
    await at(wt.repo, 'merge', '--abort').catch(() => {});
    return { error: 'conflict', detail: String(err.message || err).split('\n')[0] };
  }
  await removeWorktree(wt, git);
  return { ok: true, files };
}

// What Buddy says after a merge attempt.
function mergeSpeech(r, branch) {
  if (r.ok) return `Merged. ${r.files} file${r.files === 1 ? '' : 's'} changed in your folder.`;
  if (r.error === 'nothing') return 'The agent changed nothing, so there is nothing to merge.';
  if (r.error === 'dirty') return 'Your folder has uncommitted changes. Commit or stash them first, then say merge it.';
  if (r.error === 'conflict') return `That conflicts with your folder, so I left it alone. The work is on the branch ${branch}.`;
  return "I couldn't merge that. The agent's work is still in its worktree.";
}

module.exports = { prepareWorktree, worktreeChanges, removeWorktree, mergeWorktree, mergeSpeech };
