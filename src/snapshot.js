// Undo for agent tasks that run in place: in a folder that isn't a git repo (or a repo with no commit yet), there is
// no worktree to throw away, so before the agent starts Buddy copies the folder to <userData>/snapshots/<task id>
// (agents can't write there: Buddy's data is a protected folder) and records each file's size and modified time.
// When the task ends it records them again. Undo then puts back exactly what the agent changed, created or
// deleted, and leaves alone any file that changed again after the task ended (the user's own later edits, or a
// later task's): those are reported, never overwritten.
//
// Skipped everywhere: .git and node_modules (rebuilt by tools, and often huge) and symbolic links or junctions
// (never followed, so a link can't pull files from outside the folder into the copy or make undo write outside it).
// A folder over the limits gets no copy: take() returns { skipped }, and the task asks before running without undo.
const path = require('node:path');
const fs = require('node:fs');
const { writeJsonAtomic, readJson } = require('./jsonfile');

const SKIP_DIRS = new Set(['.git', 'node_modules']);
const LIMITS = { maxFiles: 5000, maxBytes: 500 * 1024 * 1024 };

class TooLarge extends Error {}

// root -> { files: { rel: [size, mtimeMs] }, dirs: [rel] } (rel with '/' separators). Throws TooLarge past limits.
function scan(root, limits = null) {
  const files = {}, dirs = [];
  let count = 0, bytes = 0;
  const walk = rel => {
    const abs = rel ? path.join(root, rel) : root;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) { if (!SKIP_DIRS.has(ent.name)) { dirs.push(r); walk(r); } continue; }
      if (!ent.isFile()) continue;
      let st; try { st = fs.lstatSync(path.join(root, r)); } catch { continue; } // gone meanwhile
      files[r] = [st.size, Math.round(st.mtimeMs)];
      count++; bytes += st.size;
      if (limits && (count > limits.maxFiles || bytes > limits.maxBytes)) throw new TooLarge(`more than ${limits.maxFiles} files or ${Math.round(limits.maxBytes / 1048576)} MB`);
    }
  };
  walk('');
  return { files, dirs };
}

const same = (a, b) => (!a && !b) || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);

// Copies `root` into `dir` (dir/files/... plus dir/before.json, written last: a copy without it is incomplete).
// -> { dir, files, bytes } or { skipped: reason }. Async copy: a large folder doesn't freeze the app.
async function take(root, dir, limits = LIMITS) {
  let before;
  try { before = scan(root, limits); } catch (err) { return { skipped: err instanceof TooLarge ? `the folder has ${err.message}` : `could not read the folder: ${err.message}` }; }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    let bytes = 0;
    for (const rel of Object.keys(before.files)) {
      const to = path.join(dir, 'files', rel);
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.copyFile(path.join(root, rel), to);
      bytes += before.files[rel][0];
    }
    writeJsonAtomic(path.join(dir, 'before.json'), { root, ...before }, { space: 0 });
    return { dir, files: Object.keys(before.files).length, bytes };
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    return { skipped: `could not copy the folder: ${err.message}` };
  }
}

// When the task ends: what the folder looks like now (only sizes and times). Sync: the next task in this folder
// must not start before it is recorded.
function settle(root, dir) {
  try { writeJsonAtomic(path.join(dir, 'after.json'), scan(root), { space: 0 }); return true; } catch { return false; }
}

// What the agent changed: paths whose state differs between before and after (null = absent).
function diff(before, after) {
  const out = [];
  for (const rel of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) if (!same(before.files[rel], after.files[rel])) out.push(rel);
  return out.sort();
}

// How many paths the agent changed, or null when the copy is incomplete.
function changes(dir) {
  const b = readJson(path.join(dir, 'before.json')).data, a = readJson(path.join(dir, 'after.json')).data;
  return b && a ? diff(b, a).length : null;
}

// A path inside root, never through a link: every existing parent must be a real folder inside root.
function safeTarget(root, rel) {
  if (!rel || path.isAbsolute(rel) || rel.split('/').some(p => p === '..' || p === '' || p === '.')) return null;
  const abs = path.join(root, ...rel.split('/'));
  let p = root;
  for (const part of rel.split('/').slice(0, -1)) {
    p = path.join(p, part);
    try { if (!fs.lstatSync(p).isDirectory()) return null; } catch (err) { if (err.code === 'ENOENT') break; return null; }
  }
  try { if (fs.lstatSync(abs).isSymbolicLink()) return null; } catch {}
  return abs;
}

// Puts back what the agent changed. -> { restored, removed, kept: [rel] } (kept: changed again since the task
// ended, so left as they are) or { error }. Without after.json (Buddy closed mid-task) the folder as it is now
// counts as the agent's result: everything that differs from the copy is put back, and `unsure` says so.
function restore(root, dir) {
  const before = readJson(path.join(dir, 'before.json')).data;
  if (!before?.files) return { error: 'the undo copy is incomplete' };
  let now;
  try { now = scan(root); } catch (err) { return { error: `could not read the folder: ${err.message}` }; }
  const after = readJson(path.join(dir, 'after.json')).data || now, unsure = after === now;
  const out = { restored: 0, removed: 0, kept: [], failed: [], unsure };
  for (const rel of diff(before, after)) {
    if (!same(now.files[rel], after.files[rel])) { out.kept.push(rel); continue; }
    const abs = safeTarget(root, rel);
    if (!abs) { out.failed.push(rel); continue; }
    try {
      if (before.files[rel]) {
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.copyFileSync(path.join(dir, 'files', ...rel.split('/')), abs);
        const t = before.files[rel][1] / 1000; fs.utimesSync(abs, t, t); // looks untouched again
        out.restored++;
      } else { fs.unlinkSync(abs); out.removed++; }
    } catch { out.failed.push(rel); }
  }
  // Folders the agent created that are empty now go too (deepest first); anything still holding files stays.
  const had = new Set(before.dirs || []);
  for (const rel of (now.dirs || []).filter(d => !had.has(d)).sort((a, b) => b.length - a.length)) {
    const abs = safeTarget(root, rel);
    if (abs) try { fs.rmdirSync(abs); } catch {}
  }
  return out;
}

// What Buddy says after an undo.
function restoreSpeech(r) {
  if (r.error) return `I couldn't undo that: ${r.error}.`;
  const n = r.restored + r.removed;
  const parts = [n ? `Undone. ${n} file${n === 1 ? '' : 's'} put back as they were.` : 'There was nothing of the agent\'s left to undo.'];
  if (r.kept.length) parts.push(`${r.kept.length} file${r.kept.length === 1 ? ' was' : 's were'} changed again since, so I left ${r.kept.length === 1 ? 'it' : 'them'} alone.`);
  if (r.failed.length) parts.push(`${r.failed.length} couldn't be put back.`);
  return parts.join(' ');
}

const remove = dir => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };

// Deletes every snapshot folder under `root` whose task id isn't in `keep`.
function prune(root, keep) {
  let names = [];
  try { names = fs.readdirSync(root); } catch { return; }
  for (const n of names) if (!keep.has(n)) remove(path.join(root, n));
}

module.exports = { LIMITS, scan, take, settle, changes, restore, restoreSpeech, remove, prune, diff, safeTarget };
