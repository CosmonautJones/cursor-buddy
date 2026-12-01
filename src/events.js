// Local event log (SPEC §8.6): append-only JSONL under <userData>/events, one file per local day, rotated to
// .1 past maxFileBytes, pruned by age and total size. Nothing leaves the machine. sanitizeEvent keeps only
// whitelisted fields per type (numbers, booleans, enum-like strings), so no transcript, answer, label or path
// can reach disk. categorize gives a coarse question category; the text itself is never stored.
// redactLog strips transcript-bearing lines from buddy.log for the diagnostics export.
const fs = require('node:fs');
const path = require('node:path');

// Per type: n = numbers (rounded), b = booleans, e = enum strings.
const FIELDS = {
  turn: { n: ['transcriptMs', 'firstTokenMs', 'firstAudioMs', 'totalMs', 'points', 'marks', 'marksDropped', 'bridgeAudioMs', 'deepFirstAudioMs'], e: ['model', 'mode', 'access', 'category', 'kind', 'brain'], b: ['failed', 'escalated', 'cancelled'] },
  action: { e: ['kind', 'outcome', 'by', 'access', 'reason', 'decision'], b: ['risky'] },
  agent: { n: ['durationMs', 'filesChanged', 'gaps'], e: ['phase', 'outcome', 'backend', 'tier', 'model', 'verdict'], b: ['cancelled', 'network'] },
  teach: { n: ['step', 'total'], e: ['result'] },
  error: { e: ['code', 'where'] },
  codex: { n: ['attempt', 'delayMs'], e: ['state', 'code'], b: ['restart', 'rateLimited'] },
  level: { e: ['from', 'to', 'by'] },
  mode: { e: ['from', 'to', 'by'] },
  feature: { e: ['name'] },
  reminder: { e: ['phase'] },
  vault: { e: ['kind'], b: ['ok'] },
  correction: { e: ['signal', 'app'], b: ['committed'] },
  learn: { n: ['count'], e: ['what', 'op', 'by'] },
};
const ENUM = /^[\w.+-]{1,60}$/; // one token: no spaces, so no sentence fits

// Pure: the stored form of an event, or null for an unknown type.
function sanitizeEvent(type, data = {}) {
  const f = FIELDS[type];
  if (!f || !data || typeof data !== 'object') return f ? {} : null;
  const out = {};
  for (const k of f.n || []) if (typeof data[k] === 'number' && Number.isFinite(data[k])) out[k] = Math.round(data[k]);
  for (const k of f.b || []) if (typeof data[k] === 'boolean') out[k] = data[k];
  for (const k of f.e || []) if (typeof data[k] === 'string' && ENUM.test(data[k])) out[k] = data[k];
  return out;
}

const pad = n => String(n).padStart(2, '0');
const localDate = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const FILE = /^events-(\d{4}-\d{2}-\d{2})\.jsonl(\.1)?$/;
const order = n => n.endsWith('.1') ? `${n.slice(0, -8)}0` : `${n.slice(0, -6)}1`; // a day's rotated file sorts before its live one
const dayStart = date => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

function createEventLog(dir, { maxFileBytes = 2e6, keepDays = 30, maxTotalBytes = 2e7, now = Date.now } = {}) {
  let prunedOn = null;
  const fileFor = date => path.join(dir, `events-${date}.jsonl`);
  const size = f => { try { return fs.statSync(f).size; } catch { return 0; } };

  // Drops files older than keepDays, then the oldest ones while the total is over maxTotalBytes (today's
  // live file stays).
  function prune() {
    const today = localDate(now());
    prunedOn = today;
    let names; try { names = fs.readdirSync(dir); } catch { return; }
    const files = names.map(n => ({ n, m: FILE.exec(n) })).filter(x => x.m)
      .map(x => ({ file: path.join(dir, x.n), date: x.m[1], rotated: !!x.m[2], size: size(path.join(dir, x.n)) }))
      .sort((a, b) => a.date === b.date ? Number(b.rotated) - Number(a.rotated) : a.date < b.date ? -1 : 1); // oldest first
    const cutoff = dayStart(today) - keepDays * 86_400_000;
    let total = files.reduce((s, f) => s + f.size, 0);
    for (const f of files) {
      const live = f.date === today && !f.rotated;
      if (live || (dayStart(f.date) >= cutoff && total <= maxTotalBytes)) continue;
      try { fs.unlinkSync(f.file); total -= f.size; } catch {}
    }
  }

  function record(type, data) {
    const clean = sanitizeEvent(type, data);
    if (!clean) return false;
    const t = now(), date = localDate(t), file = fileFor(date);
    const line = JSON.stringify({ t: new Date(t).toISOString(), type, ...clean }) + '\n';
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (prunedOn !== date) prune();
      if (size(file) + line.length > maxFileBytes && size(file) > 0) {
        try { fs.unlinkSync(`${file}.1`); } catch {}
        fs.renameSync(file, `${file}.1`);
      }
      fs.appendFileSync(file, line);
      return true;
    } catch { return false; }
  }

  // Events with fromMs <= t <= toMs, oldest first.
  function readRange(fromMs, toMs) {
    const from = localDate(fromMs - 86_400_000), to = localDate(toMs + 86_400_000); // a day either side: UTC vs local
    let names; try { names = fs.readdirSync(dir); } catch { return []; }
    const out = [];
    for (const n of names.sort((a, b) => order(a) < order(b) ? -1 : 1)) { // per day: the rotated .1 (older) before the live file
      const m = FILE.exec(n);
      if (!m || m[1] < from || m[1] > to) continue;
      let text; try { text = fs.readFileSync(path.join(dir, n), 'utf8'); } catch { continue; }
      for (const line of text.split('\n')) {
        if (!line) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        const ms = Date.parse(ev?.t);
        if (ms >= fromMs && ms <= toMs) out.push(ev);
      }
    }
    return out.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  }

  try { fs.mkdirSync(dir, { recursive: true }); prune(); } catch {}
  return { dir, record, readRange, prune };
}

// Pure keyword classifier, first match wins. Only the category is stored.
const CATEGORIES = [
  ['remember', /^\W*(?:please\s+)?(?:remember|don'?t forget|note) (?:that|this)\b/],
  ['reminder', /\bremind me\b|\b(?:set|start) (?:a|an|the) (?:timer|alarm|reminder)\b|\btimer for\b/],
  ['recall', /\bwhat (?:was|were|did) i (?:doing|working on|do)\b|\b(?:yesterday|last week)\b/],
  ['teach', /\bteach me\b|\bshow me how\b|\bwalk me through\b|\blesson\b|\btutorial\b/],
  ['delegate', /\b(?:agent|script|refactor|run the tests|write (?:a|some) (?:code|function|program))\b|\bin (?:my|the) (?:repo|folder|project)\b/],
  ['clipboard', /\bclipboard\b|\bwhat i (?:just )?copied\b|\bi (?:just )?copied\b/],
  ['reply', /\b(?:reply|respond) to\b|\bdraft (?:a|an|my)? ?(?:reply|response|email|message)\b|\bwrite (?:a |an )?(?:reply|response)\b/],
  ['summarize', /\bsummari[sz]e\b|\bsum (?:this|it) up\b|\btl;?dr\b|\bthe gist\b/],
  ['act', /^\W*(?:(?:please|can you|could you)\s+)?(?:click|double.?click|right.?click|open|close|type|press|scroll|drag|select|fill|save|send|go to|navigate)\b|\bdo it for me\b/],
  ['where-is', /\bwhere(?:'s| is| are| do i find| can i find)\b|\bwhich (?:button|menu|tab|icon)\b|\bfind the\b/],
  ['how-to', /\bhow (?:do|can|would|should|to) (?:i|you|we)?\b|\bhow to\b/],
  ['explain', /\bwhat(?:'s| is| are| does| do)\b|\bwhy\b|\bexplain\b|\bwhat .* mean\b/],
  ['chit-chat', /^\W*(?:hi|hello|hey|yo|thanks|thank you|good (?:morning|afternoon|evening|night)|how are you|nice|cool|awesome|okay|ok)\b/],
];
function categorize(text) {
  const t = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return 'other';
  for (const [name, re] of CATEGORIES) if (re.test(t)) return name;
  return 'other';
}

// Pure: buddy.log without what the user said or Buddy answered. Transcript-bearing lines go; lines that
// echo user text (action labels, agent titles, lesson goals) keep only what comes before the first ': ';
// older ones with the label inline ("action auto click Notes box") keep their first two words.
const DROP = [/heard \(/, /answer \(/, /reply to "/, /lesson start:/, /caption/i, /\bagent \S+ \|/, /\bagent a\d+ \w+: .*\|/, /\blearned: (?:rule|lesson|recipe)\b/];
const ECHO = /^(\[[^\]]*\] )((?:action|plan approved|act loop|agent|lesson|ignored|first-turn|vault remember)\b[^]*?): /;
// An agent note's file name carries the task title (older logs wrote it after 'vault write').
const INLINE = /^(\[[^\]]*\] )(action \S+|agent task|vault write(?= .* - agent ))\s.+$/;
function redactLog(text) {
  return String(text || '').split(/\r?\n/).filter(l => !DROP.some(re => re.test(l))).map(l => {
    const m = ECHO.exec(l);
    if (m) return `${m[1]}${m[2]}: [redacted]`;
    const i = INLINE.exec(l);
    return i ? `${i[1]}${i[2]} [redacted]` : l;
  }).join('\n');
}

// Pure: the only files the diagnostics zip may hold, by name (SPEC §11.10): the redacted log, settings and the event
// files. Never learned.json, learned-shots/, history.json, reminders or agents.
const diagnosticsAllowed = name => name === 'buddy.log' || name === 'settings.json' || /^events\/events-[\d-]+\.jsonl(\.1)?$/.test(name);

module.exports = { FIELDS, sanitizeEvent, createEventLog, categorize, redactLog, localDate, diagnosticsAllowed };
