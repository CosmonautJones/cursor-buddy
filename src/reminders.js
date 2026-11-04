// Reminders and timers (SPEC §8.8): kept in <userData>/reminders.json, fired by main's 15 s scheduler. A
// reminder fires once: take() removes the due ones and saves before main shows them. Ones more than MISSED_MS
// late (Buddy was closed or the PC slept) are marked missed. dueReminders is pure and unit tested.
const fs = require('node:fs');
const path = require('node:path');

const MISSED_MS = 60_000, MAX = 50;

// The reminders due at `now`, oldest first, each with missed: true when it is more than MISSED_MS late.
function dueReminders(list, now) {
  return list.filter(r => r.at <= now).sort((a, b) => a.at - b.at).map(r => ({ ...r, missed: now - r.at > MISSED_MS }));
}
const upcoming = list => list.slice().sort((a, b) => a.at - b.at);

// file null: in memory only (snapshots).
function createReminders(file, { now = Date.now } = {}) {
  let list = [];
  if (file) try { list = JSON.parse(fs.readFileSync(file, 'utf8')).filter(r => r && Number.isFinite(r.at) && typeof r.text === 'string'); } catch {}
  const save = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(list, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  };
  let seq = 0;
  return {
    list: () => upcoming(list),
    // null when MAX are already set: refused rather than dropped later without a word.
    add({ at, text, timer = false }) {
      if (list.length >= MAX) return null;
      const r = { id: `r${now().toString(36)}${(seq++).toString(36)}`, at, text: String(text).slice(0, 200), timer: !!timer, createdAt: now() };
      list = upcoming([...list, r]);
      save();
      return r;
    },
    cancel(id) { const r = list.find(x => x.id === id); if (r) { list = list.filter(x => x !== r); save(); } return r || null; },
    cancelNext() { const r = upcoming(list)[0]; return r ? this.cancel(r.id) : null; },
    take(at = now()) {
      const due = dueReminders(list, at);
      if (due.length) { const ids = new Set(due.map(r => r.id)); list = list.filter(r => !ids.has(r.id)); save(); }
      return due;
    },
  };
}

module.exports = { dueReminders, createReminders, MISSED_MS, MAX };
