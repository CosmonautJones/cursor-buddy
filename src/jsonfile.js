// Crash-safe JSON files for Buddy's own state (settings, history, agent tasks, reminders, lessons).
// writeJsonAtomic: the new text goes to a temp file that is flushed to disk, the current file becomes `<file>.bak`,
// then the temp file is renamed over it. A crash or power cut at any point leaves either the old or the new file
// whole (between the two renames only the .bak exists, which readJson then loads).
// readJson: a file that is missing or doesn't parse falls back to `<file>.bak`. A file that doesn't parse (a
// half-written disk sector, a hand edit with a typo) is kept beside it as `<file>.corrupt-<time>` rather than
// silently overwritten by defaults, so nothing the user had is lost.
const path = require('node:path');
const fs = require('node:fs');

// Windows: an antivirus or indexer briefly holding the file makes rename fail with EPERM/EBUSY/EACCES; retry a few times.
function renameRetry(from, to, tries = 5) {
  for (let i = 1; ; i++) {
    try { return fs.renameSync(from, to); }
    catch (err) {
      if (i >= tries || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * i); // short sync back-off: callers are synchronous
    }
  }
}

// Throws on failure (the caller decides whether to log); the current file is never left half written.
function writeJsonAtomic(file, data, { space = 2 } = {}) {
  const text = JSON.stringify(data, null, space);
  if (text === undefined) throw new Error('nothing to write');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (fs.existsSync(file)) renameRetry(file, `${file}.bak`);
    renameRetry(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

const parse = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// -> { data, from } with from 'file' | 'backup' | 'none' (data null). log: where a recovery is reported.
// valid(data): a parsed file that fails it (wrong shape) is treated like one that doesn't parse.
function readJson(file, { log = () => {}, valid = () => true, now = Date.now } = {}) {
  let bad = false;
  try {
    const data = parse(file);
    if (valid(data)) return { data, from: 'file' };
    bad = true;
  } catch (err) { if (err.code !== 'ENOENT') bad = true; }
  const name = path.basename(file);
  if (bad) {
    const kept = `${file}.corrupt-${new Date(now()).toISOString().replace(/[:.]/g, '-')}`;
    try { renameRetry(file, kept); log(`${name}: unreadable, kept as ${path.basename(kept)}`); }
    catch (err) { log(`${name}: unreadable and could not be set aside: ${err.message}`); }
  }
  try {
    const data = parse(`${file}.bak`);
    if (valid(data)) { log(`${name}: restored from the last good copy (${name}.bak)`); return { data, from: 'backup' }; }
  } catch {}
  if (bad) log(`${name}: no good copy to restore, starting from defaults`);
  return { data: null, from: 'none' };
}

module.exports = { writeJsonAtomic, readJson };
