// Offline check of the event log and the diagnostics zip (no Electron, never touches %APPDATA%): writes 3 days
// of synthetic events through the real createEventLog with tiny caps and asserts rotation and pruning, then
// zips a redacted sample log plus the event files with src/zip.js, extracts it with PowerShell Expand-Archive
// and asserts every file came back intact and no line carries a transcript. Exit code 1 on failure.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { createEventLog, redactLog } = require('../src/events.js');
const { zip } = require('../src/zip.js');

const DAY = 86_400_000;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-events-check-'));
const dir = path.join(root, 'events');
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
const sizes = () => Object.fromEntries(fs.readdirSync(dir).sort().map(f => [f, fs.statSync(path.join(dir, f)).size]));
try {
  // Day 1 and 2 fill up, day 3 starts: keepDays 1 drops day 1 by age, maxTotalBytes then trims day 2 (its .1 goes first).
  const start = new Date(); start.setHours(12, 0, 0, 0);
  let t = start.getTime() - 2 * DAY;
  const log = createEventLog(dir, { now: () => t, maxFileBytes: 1500, keepDays: 1, maxTotalBytes: 1500 });
  const day = () => { for (let i = 0; i < 30; i++) { log.record('turn', { transcriptMs: 400 + i, firstTokenMs: 900, firstAudioMs: 1700 + i, totalMs: 2400, model: 'gpt-6-luna', category: 'where-is', text: 'heard (1ms): secret' }); t += 60_000; } };
  day();
  const d1 = sizes();
  check(Object.keys(d1).some(f => f.endsWith('.jsonl.1')), `day 1 rotated to .1 (${JSON.stringify(d1)})`);
  check(Object.values(d1).every(n => n <= 1500), 'no file over the 1500-byte cap');
  t += DAY; day();
  const d2 = sizes(), day1 = Object.keys(d1)[0].slice(0, 'events-YYYY-MM-DD'.length);
  check(Object.keys(d2).some(f => !f.startsWith(day1)), `day 2 has its own file (${Object.keys(d2).join(', ')})`);
  t += DAY; log.record('feature', { name: 'ink' });
  const d3 = sizes();
  check(!Object.keys(d3).some(f => f.startsWith(day1)), `day 1 pruned by age (${Object.keys(d3).join(', ')})`);
  const older = Object.entries(d3).filter(([f]) => !f.endsWith(`${new Date(t).getDate().toString().padStart(2, '0')}.jsonl`)).reduce((s, [, n]) => s + n, 0);
  check(older <= 1500 && !Object.keys(d3).some(f => f.endsWith(".jsonl.1")), `size cap pruned the oldest (day 2 .1); older files within 1500 bytes (${older})`);
  const text = Object.keys(d3).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
  check(!text.includes('secret') && !text.includes('heard'), 'no free text reached the event files');
  const back = log.readRange(t - 3 * DAY, t);
  check(back.length > 0 && back.at(-1).type === 'feature', `readRange reads back ${back.length} events, newest last`);

  // The zip: a log with transcript lines, redacted, plus the event files.
  const ts = `[${new Date().toISOString()}]`;
  const rawLog = [`${ts} Cursor Buddy started`, `${ts} heard (412ms): where is my payslip`, `${ts} answer (completed, first token 900ms, total 2000ms): Top right.`, `${ts} reply to "Click Pay": yes`, `${ts} action proposed: Click "Pay" (step 1/10, ask: ask)`, `${ts} codex ready in 900ms, model=gpt-6-luna`].join('\n');
  const entries = [{ name: 'buddy.log', data: redactLog(rawLog) }, { name: 'settings.json', data: '{"access":"ask"}' },
    ...fs.readdirSync(dir).sort().map(f => ({ name: `events/${f}`, data: fs.readFileSync(path.join(dir, f)) }))];
  const zipFile = path.join(root, 'cursor-buddy-diagnostics-check.zip'), out = path.join(root, 'unzipped');
  fs.writeFileSync(zipFile, zip(entries));
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zipFile}' -DestinationPath '${out}' -Force`], { stdio: 'pipe' });
  for (const e of entries) {
    const f = path.join(out, ...e.name.split('/'));
    check(fs.existsSync(f) && Buffer.compare(fs.readFileSync(f), Buffer.from(e.data)) === 0, `Expand-Archive gave back ${e.name} intact`);
  }
  const all = entries.map(e => fs.readFileSync(path.join(out, ...e.name.split('/')), 'utf8')).join('\n').split('\n');
  check(!all.some(l => /heard \(|answer \(/.test(l)), 'no extracted line matches heard (|answer (');
  check(!all.some(l => /payslip|Top right|"Pay"/.test(l)), 'no user or Buddy text in the extracted files');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log(failed ? `${failed} check(s) FAILED` : 'events check passed');
process.exit(failed ? 1 : 0);
