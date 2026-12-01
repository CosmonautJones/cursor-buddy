// Smoke launch for CI: starts the app from source with Electron and passes once the main process logs
// "Cursor Buddy started" and is still alive a few seconds later. Fails when it exits early, logs an uncaught
// error, or never gets there. It only proves the app boots: Codex sign-in, the hotkey, speech and agents are
// not exercised. Meant for CI runners: on a dev machine it shares Buddy's settings folder, and it exits at once
// while Buddy itself is running (single-instance lock). Usage: node scripts/smoke-launch.mjs [timeoutSeconds] [extra Electron args, e.g. --no-sandbox as root on Linux]
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT_MS = (Number(process.argv[2]) || 120) * 1000;
const SETTLE_MS = 8000; // after "started": long enough for an early crash in the overlays, panel or engine window
const STARTED = /Cursor Buddy started/;
const FATAL = /Uncaught|UnhandledPromiseRejection|A JavaScript error occurred|Error: Cannot find module/;

const electron = createRequire(import.meta.url)('electron'); // the binary's path
const child = spawn(electron, [ROOT, ...process.argv.slice(3)], { cwd: ROOT, detached: process.platform !== 'win32', env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' } });

let out = '', started = false, done = false;
const finish = (ok, why) => {
  if (done) return; done = true;
  clearTimeout(timer);
  if (child.exitCode === null) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-child.pid, 'SIGKILL');
    } catch {}
  }
  console.log(`\n--- app output (last 4000 chars) ---\n${out.slice(-4000)}\n---`);
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${why}`);
  process.exit(ok ? 0 : 1);
};
const onData = d => {
  out += d;
  if (FATAL.test(out)) return finish(false, 'the app logged an uncaught error');
  if (!started && STARTED.test(out)) {
    started = true;
    setTimeout(() => finish(true, `started and still running after ${SETTLE_MS / 1000}s`), SETTLE_MS);
  }
};
child.stdout.setEncoding('utf8').on('data', onData);
child.stderr.setEncoding('utf8').on('data', onData);
child.on('error', err => finish(false, `could not launch Electron: ${err.message}`));
child.on('exit', (code, signal) => finish(false, `the app exited ${started ? 'right after starting' : 'before starting'} (code ${code}, signal ${signal})`));
const timer = setTimeout(() => finish(false, `no "Cursor Buddy started" within ${TIMEOUT_MS / 1000}s`), TIMEOUT_MS);
