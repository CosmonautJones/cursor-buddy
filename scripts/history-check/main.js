// Hidden fixture windows only: real panel rendering, expansion, pagination and copy IPC.
const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { DEFAULTS } = require('../../src/settings');
const ROOT = path.join(__dirname, '../..'), OUT = path.join(ROOT, 'test-results');
const prompt = 'Create a multiplayer space racing game.\n' + 'Include custom craft design and a race editor. '.repeat(100);
app.disableHardwareAcceleration();
const settle = win => win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
let copied = '';
const rows = Array.from({ length: 45 }, (_, i) => ({ id: String(i), at: new Date().toISOString(), user: `Request ${i}: type this prompt into the box`, assistant: prompt, raw: `[DRAFT:${prompt}] Pasting it.`, status: 'complete' }));
// the oldest request ran as a two-step act loop: its continuations fold into it, so there are still 45 entries
rows.splice(1, 0, { id: 'c1', at: rows[0].at, user: '(continuing) Request 0: type this prompt into the box', assistant: 'Clicking the box.', status: 'complete' }, { id: 'c2', at: rows[0].at, user: '(continuing) Request 0: type this prompt into the box', assistant: 'Done.', status: 'complete' });
const responses = { 'settings:get': DEFAULTS, 'status:get': { codex: 'ready', stt: 'ready', tts: 'ready', models: [], voices: [] }, 'history:get': rows, 'agents:list': [], 'lesson:get': { state: 'off', steps: [], done: [] }, 'reminders:list': [] };
for (const [name, value] of Object.entries(responses)) ipcMain.handle(name, () => value);
ipcMain.handle('history:copy', (_e, text) => { copied = text; return true; });
ipcMain.handle('history:clear', () => []);
app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  nativeTheme.themeSource = 'dark';
  const win = new BrowserWindow({ show: false, width: 430, height: 760, webPreferences: { backgroundThrottling: false, preload: path.join(ROOT, 'src/preload.js') } });
  const errors = [];
  win.webContents.on('console-message', e => { if (e.level === 'error') errors.push(e.message); });
  await win.loadFile(path.join(ROOT, 'src/panel/panel.html'));
  await win.webContents.executeJavaScript(`new Promise(resolve => { const timer = setInterval(() => { if (document.querySelector('#history .item')) { clearInterval(timer); resolve(); } }, 20); })`);
  assert.equal(await win.webContents.executeJavaScript("document.querySelectorAll('#history > .item').length"), 30);
  await win.webContents.executeJavaScript("document.querySelector('#history > button').click(); document.querySelector('#history .history-summary').click(); document.querySelector('#history').scrollIntoView();");
  assert.equal(await win.webContents.executeJavaScript("document.querySelectorAll('#history > .item').length"), 45);
  assert.equal(await win.webContents.executeJavaScript("document.querySelector('#history .item').open"), true);
  const texts = await win.webContents.executeJavaScript("Array.from(document.querySelectorAll('#history .item:first-child .history-full > .history-text'), n => n.textContent)");
  assert.equal(texts[1], prompt);
  await win.webContents.executeJavaScript("document.querySelectorAll('#history .history-actions button')[1].click()");
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(copied, prompt);
  const loop = await win.webContents.executeJavaScript("(() => { const it = [...document.querySelectorAll('#history > .item')].pop(); return { u: it.querySelector('.u').textContent, steps: it.querySelectorAll('.history-steps li').length, raw: !!it.querySelector('.history-raw') }; })()");
  assert.deepEqual(loop, { u: 'Request 0: type this prompt into the box · 3 steps', steps: 3, raw: true });
  assert.equal(await win.webContents.executeJavaScript("document.querySelector('#history .item').scrollWidth <= document.querySelector('#history .item').clientWidth"), true);
  await settle(win);
  fs.writeFileSync(path.join(OUT, 'history-expanded.png'), (await win.webContents.capturePage()).toPNG());
  assert.deepEqual(errors, []);
  const fixture = new BrowserWindow({ show: false, width: 1000, height: 700, webPreferences: { backgroundThrottling: false } });
  await fixture.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<html><body style="padding:60px;font:20px Arial;background:#f3f4f6"><h1>Build a game</h1><label for="prompt">Game prompt</label><br><textarea id="prompt" autofocus placeholder="Describe the game to build" style="margin-top:20px;width:780px;height:300px;font:20px Arial"></textarea><p>Your draft stays here until you press Build.</p><button>Build</button></body></html>'));
  await settle(fixture);
  fs.writeFileSync(path.join(OUT, 'action-prompt-fixture.png'), (await fixture.webContents.capturePage()).toPNG());
  console.log('PASS: 45 full exchanges (one folded act loop), expansion, exact copy, wrapping; synthetic prompt screenshot saved.');
  app.exit(0);
}).catch(err => { console.error(err); app.exit(1); });

