// Task board under load: the real panel page (src/panel) fed by the real AgentManager (src/agents.js) holding 50 saved
// tasks while 3 fake agents stream Codex events. Reports what the main process spends building the task list per
// update, and the panel renderer's main-thread time (Chrome's Performance metrics) while the panel is shown and while
// it is hidden, as it is most of the time. No Buddy settings, Codex or network are touched.
// Usage: npx electron scripts/board-probe/main.js [--no-sandbox]   (Linux CI: under xvfb-run)
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { AgentManager } = require('../../src/agents');
const { DEFAULTS } = require('../../src/settings');
const { sampleTask } = require('../perf-sample.cjs');

const SAVED = 50, RUNNING = 3, SECONDS = 10, EVENTS_PER_S = 4; // per running agent: a command start, its result, edits…
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-board-'));
fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({ version: 1, tasks: Array.from({ length: SAVED }, (_, i) => sampleTask(i)) }));
const children = [];
const spawnFn = () => { const c = new EventEmitter(); Object.assign(c, { pid: 4000 + children.length, exitCode: null, stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() }); children.push(c); return c; };
const agents = new AgentManager({ file: path.join(dir, 'agents.json'), keep: 50, maxRunning: RUNNING, exe: () => 'codex', spawnFn, kill: () => {} });

ipcMain.on('probe:answers', e => { e.returnValue = { 'settings:get': { ...DEFAULTS, onboardingDone: true, agentFolder: 'D:\\code\\app', agentFolders: ['D:\\code\\app'] }, 'status:get': { version: 'probe', codex: 'ready', stt: 'ready', tts: 'ready', models: [], voices: [] }, 'history:get': [], 'agents:list': agents.list(), 'lesson:get': null, 'reminders:list': [] }; });

const LINES = [
  '{"type":"item.started","item":{"type":"command_execution","command":"npm test"}}',
  '{"type":"item.completed","item":{"type":"command_execution","command":"npm test","exit_code":0,"aggregated_output":"# tests 214\\n# pass 214\\n# fail 0"}}',
  '{"type":"item.completed","item":{"type":"file_change","changes":[{"path":"D:\\\\code\\\\app\\\\src\\\\totals.js"}]}}',
  '{"type":"item.completed","item":{"type":"agent_message","text":"Working on the totals: refunds now count."}}',
];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const metrics = async wc => Object.fromEntries((await wc.debugger.sendCommand('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
const busyMs = (a, b) => Math.round((b.TaskDuration - a.TaskDuration) * 1000);

// What main.js's onAgentUpdate does with the list per update. PROBE_MAIN=old: before the 2026-12-02 audit (the list
// broadcast to every window, the engine and overlays included, then built twice more for the tray and board counts);
// default: after (built once, sent to the panel only).
const OLD_MAIN = process.env.PROBE_MAIN === 'old';
async function stream(win, label) {
  let updates = 0, mainMs = 0;
  const onUpdate = () => {
    const t = performance.now();
    const list = agents.list();
    if (OLD_MAIN) { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('probe:fire', 'agents', list); agents.list(); agents.list(); }
    else win.webContents.send('probe:fire', 'agents', list);
    mainMs += performance.now() - t; updates++;
  };
  agents.on('update', onUpdate);
  const before = await metrics(win.webContents);
  const end = Date.now() + SECONDS * 1000;
  let k = 0;
  while (Date.now() < end) {
    for (const c of children.slice(-RUNNING)) c.stdout.write(LINES[k % LINES.length] + '\n');
    k++;
    await sleep(1000 / EVENTS_PER_S);
  }
  await sleep(300);
  const after = await metrics(win.webContents);
  agents.off('update', onUpdate);
  const ms = busyMs(before, after);
  console.log(`${label}: ${updates} updates in ${SECONDS} s; main ${(mainMs / updates).toFixed(2)} ms per update; panel renderer busy ${ms} ms (${(ms / SECONDS / 10).toFixed(1)}% of one core)`);
}

process.on('unhandledRejection', e => { console.log(`board probe failed: ${e.stack}`); app.exit(1); });
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 400, height: 640, show: true, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: false } });
  // Stand-ins for the engine and overlay windows, which got every list before the audit (PROBE_MAIN=old).
  for (let i = 0; i < 3; i++) new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: false } }).loadURL('about:blank');
  await win.loadFile(path.join(__dirname, '..', '..', 'src', 'panel', 'panel.html'));
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Performance.enable');
  await win.webContents.executeJavaScript("showTab('tasks')");
  // One full board render with 50 saved tasks, timed in the page.
  const one = await win.webContents.executeJavaScript('(() => { const t = performance.now(); for (let i = 0; i < 20; i++) renderTasks(); return (performance.now() - t) / 20; })()');
  console.log(`one board render, ${SAVED} saved tasks: ${one.toFixed(1)} ms`);
  for (let i = 0; i < RUNNING; i++) agents.start({ title: `streaming task ${i + 1}`, instructions: 'probe', folder: `D:\\code\\app${i}`, worktree: { workdir: `D:\\wt\\${i}`, branch: `b${i}` } });
  await sleep(200);
  await stream(win, 'panel shown');
  win.hide(); await sleep(300);
  await stream(win, 'panel hidden');
  // A message the user just got on the board (e.g. "Follow-up offered") must survive the next agent updates.
  win.show(); await sleep(200);
  const forward = () => win.webContents.send('probe:fire', 'agents', agents.list());
  agents.on('update', forward);
  await win.webContents.executeJavaScript("typeof boardNote === 'function' ? boardNote('Follow-up offered: press Enter to start') : (document.getElementById('board-sum').textContent = 'Follow-up offered: press Enter to start')");
  for (let i = 0; i < 3; i++) { children[children.length - 1].stdout.write(LINES[i] + '\n'); await sleep(400); }
  const kept = await win.webContents.executeJavaScript("[document.getElementById('board-note')?.textContent, document.getElementById('board-sum').textContent].filter(Boolean).join(' | ')");
  console.log(`board message 1.2 s and 3 updates later: ${/Follow-up offered/.test(kept) ? 'still shown' : 'gone'} ("${kept}")`);
  const cards = await win.webContents.executeJavaScript("document.querySelectorAll('#agent-tasks .task').length");
  console.log(`cards on the board: ${cards} of ${agents.list().length} tasks`);
  agents.off('update', forward);
  if (process.env.PROBE_SHOT) fs.writeFileSync(process.env.PROBE_SHOT, (await win.webContents.capturePage()).toPNG());
  for (const c of children) { c.exitCode = 0; c.emit('exit', 0); }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(0);
});
