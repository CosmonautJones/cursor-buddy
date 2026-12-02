// Startup and idle-cost probe: launches the app from source several times, each with a fresh, throwaway settings
// folder (never yours), and reports the median time to "Cursor Buddy started" and to the first window painted, then
// the process tree's memory and CPU after it settles. Main logs "startup: ready …, panel … ms" (ms since the process
// started) once the engine, overlays and panel have loaded; that line is printed per run. Optional: seed the task board with N saved tasks first.
// Memory and CPU come from /proc on Linux (PSS summed over Electron's processes); elsewhere from Electron's own
// app.getAppMetrics() (working set, which counts shared pages per process, so it reads higher than PSS).
// The speech models download from Hugging Face on first run: with no network (or no cache) they fail fast, so the
// numbers then leave out the Whisper and Kokoro workers' model memory. Say which case you measured.
// Usage: node scripts/perf-probe.mjs [--runs 5] [--tasks 0] [--settle 15] [--fresh] [extra Electron args, e.g. --no-sandbox]
//   --fresh: first run ever (onboarding shown); default is a returning user (onboarding done).
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf(`--${name}`); if (i < 0) return dflt; const v = argv[i + 1]; argv.splice(i, 2); return Number(v); };
const flag = name => { const i = argv.indexOf(`--${name}`); if (i < 0) return false; argv.splice(i, 1); return true; };
const RUNS = opt('runs', 5), TASKS = opt('tasks', 0), SETTLE_S = opt('settle', 15), FRESH = flag('fresh');
const electron = createRequire(import.meta.url)('electron');
const TIMEOUT_MS = 120_000;

// A realistic ended task as agents.json keeps it: summary, 30 commands, 50 files, Buddy's check.
function sampleTask(i, now) {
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

function prepareHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-perf-'));
  // userData: %APPDATA%\cursor-buddy on Windows, $XDG_CONFIG_HOME/cursor-buddy on Linux.
  const userData = process.platform === 'win32' ? path.join(home, 'AppData', 'Roaming', 'cursor-buddy') : path.join(home, '.config', 'cursor-buddy');
  fs.mkdirSync(userData, { recursive: true });
  if (!FRESH) fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ onboardingDone: true }));
  if (TASKS) { const now = Date.now(); fs.writeFileSync(path.join(userData, 'agents.json'), JSON.stringify({ version: 1, tasks: Array.from({ length: TASKS }, (_, i) => sampleTask(i, now)) })); }
  const env = { ...process.env, ELECTRON_ENABLE_LOGGING: '1', BUDDY_PERF: '1', HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') };
  return { home, env };
}

// Every process under pid (Linux): Electron's main, GPU, utility and renderer processes.
function tree(pid) {
  const kids = new Map();
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try { const stat = fs.readFileSync(`/proc/${d}/stat`, 'utf8'); const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]); (kids.get(ppid) || kids.set(ppid, []).get(ppid)).push(Number(d)); } catch {}
  }
  const out = [], stack = [pid];
  while (stack.length) { const p = stack.pop(); out.push(p); stack.push(...(kids.get(p) || [])); }
  return out;
}
const pssKb = pid => { try { return Number(/^Pss:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] || 0); } catch { return 0; } };
const cpuTicks = pid => { try { const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); const f = s.slice(s.lastIndexOf(')') + 2).split(' '); return Number(f[11]) + Number(f[12]); } catch { return 0; } };
const sumTicks = pids => pids.reduce((n, p) => n + cpuTicks(p), 0);
const TICK_HZ = 100;

function runOnce() {
  const { home, env } = prepareHome();
  return new Promise(resolve => {
    const t0 = performance.now();
    const child = spawn(electron, [ROOT, ...argv], { cwd: ROOT, detached: process.platform !== 'win32', env });
    let out = '', started = null, done = false, metrics = {};
    const finish = (result) => {
      if (done) return; done = true;
      try { process.platform === 'win32' ? execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) : process.kill(-child.pid, 'SIGKILL'); } catch {}
      setTimeout(() => { fs.rmSync(home, { recursive: true, force: true }); resolve(result); }, 300);
    };
    const onData = d => {
      out += d;
      if (started == null && /Cursor Buddy started/.test(out)) {
        started = performance.now() - t0;
        setTimeout(async () => {
          if (process.platform === 'linux') {
            const pids = tree(child.pid);
            const before = sumTicks(pids), at = performance.now();
            await new Promise(r => setTimeout(r, 5000));
            const now = tree(child.pid);
            metrics = { procs: now.length, pssMb: now.reduce((n, p) => n + pssKb(p), 0) / 1024, cpuPct: ((sumTicks(now) - before) / TICK_HZ) / ((performance.now() - at) / 1000) * 100 };
          } else {
            const perf = [...out.matchAll(/perf: (\d+) processes, (\d+) MB working set, ([\d.]+)% CPU/g)].pop();
            if (perf) metrics = { procs: Number(perf[1]), wsMb: Number(perf[2]), cpuPct: Number(perf[3]) };
          }
          const sm = /startup: (.*)/.exec(out)?.[1] || '', ms = k => Number(new RegExp(`${k} (\\d+) ms`).exec(sm)?.[1]) || null;
          finish({ started, ...metrics, startup: sm, panel: ms('panel'), overlay: ms('overlay'), engine: ms('engine') });
        }, SETTLE_S * 1000);
      }
    };
    child.stdout.setEncoding('utf8').on('data', onData);
    child.stderr.setEncoding('utf8').on('data', onData);
    child.on('exit', code => finish({ error: `exited early (code ${code})`, tail: out.slice(-1500) }));
    setTimeout(() => finish({ error: 'timed out', tail: out.slice(-1500) }), TIMEOUT_MS);
  });
}

const median = xs => { const s = xs.filter(x => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const results = [];
for (let i = 0; i < RUNS; i++) {
  const r = await runOnce();
  if (r.error) { console.log(`run ${i + 1}: ${r.error}\n${r.tail}`); process.exit(1); }
  results.push(r);
  const mem = r.pssMb ? `${Math.round(r.pssMb)} MB PSS` : r.wsMb ? `${r.wsMb} MB working set` : '';
  console.log(`run ${i + 1}: started ${Math.round(r.started)} ms${mem ? `, ${r.procs} processes, ${mem}, ${r.cpuPct.toFixed(1)}% CPU idle` : ''}${r.startup ? ` | ${r.startup}` : ''}`);
}
const pick = k => median(results.map(r => r[k]));
const memo = pick('pssMb') ? `${Math.round(pick('pssMb'))} MB PSS` : pick('wsMb') ? `${pick('wsMb')} MB working set` : '';
console.log(`\nmedian of ${RUNS} (${FRESH ? 'first run' : 'returning user'}, ${TASKS} saved tasks): "started" logged ${Math.round(pick('started'))} ms after launch` +
  (pick('panel') ? `; since process start: engine ${pick('engine')} ms, overlay ${pick('overlay')} ms, panel ${pick('panel')} ms` : '') +
  (memo ? `; ${memo}, ${pick('cpuPct').toFixed(1)}% CPU (${process.platform === 'linux' ? `5 s after ${SETTLE_S} s idle` : 'last 10 s sample'})` : ''));
