// Cursor Buddy main process: overlays, push-to-talk hotkey, screen capture and
// the voice -> vision model -> voice + pointing loop.
const { app, BrowserWindow, screen, desktopCapturer, ipcMain, protocol, net, session, Tray, Menu, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { uIOhook, UiohookKey } = require('uiohook-napi');
const { CodexBrain } = require('./codex');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('./prompt');

const ROOT = path.join(__dirname, '..');
const SELFTEST = process.argv.includes('--selftest');
const logFile = path.join(app.getPath('userData'), 'buddy.log');
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(logFile, line + '\n'); } catch {}
}

// ---------- settings ----------
const settingsFile = path.join(app.getPath('userData'), 'settings.json');
const DEFAULTS = { model: 'gpt-6-luna', fast: true, voice: 'af_heart', speed: 1.05, sttModel: 'onnx-community/whisper-small.en' };
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) }; } catch {}
const saveSettings = () => { try { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); } catch {} };

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
app.commandLine.appendSwitch('enable-unsafe-webgpu');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!SELFTEST && !app.requestSingleInstanceLock()) app.quit();

let engine, tray, brain;
const overlays = new Map(); // displayId -> { win, display }
const status = { codex: 'starting', stt: 'loading', tts: 'loading' };

// ---------- windows ----------
function logConsole(win, name) {
  win.webContents.on('console-message', e => { if (e.level === 'error' && !/onnxruntime/.test(e.message)) log(`[${name} console] ${e.message}`); });
  win.webContents.on('render-process-gone', (_e, d) => log(`[${name}] renderer gone: ${d.reason}`));
}

function createEngine() {
  engine = new BrowserWindow({
    show: false, width: 400, height: 300,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
  });
  engine.loadURL('app://buddy/src/engine/engine.html');
  logConsole(engine, 'engine');
}

function createOverlays() {
  for (const { win } of overlays.values()) win.destroy();
  overlays.clear();
  for (const display of screen.getAllDisplays()) {
    const { x, y, width, height } = display.bounds;
    const win = new BrowserWindow({
      x, y, width, height, transparent: true, frame: false, resizable: false, movable: false,
      focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true);
    win.setContentProtection(true); // keep the buddy out of its own screenshots
    win.loadURL('app://buddy/src/overlay/overlay.html');
    logConsole(win, 'overlay');
    win.once('ready-to-show', () => { win.setBounds(display.bounds); win.showInactive(); });
    overlays.set(display.id, { win, display });
  }
}

const toOverlays = (channel, data) => { for (const { win } of overlays.values()) if (!win.isDestroyed()) win.webContents.send(channel, data); };
const toEngine = (channel, data) => engine && !engine.isDestroyed() && engine.webContents.send(channel, data);

// ---------- cursor tracking ----------
let pointingDisplay = null, lastCursorKey = '';
function trackCursor() {
  const p = screen.getCursorScreenPoint();
  const key = `${p.x},${p.y},${pointingDisplay}`;
  if (key === lastCursorKey) return;
  lastCursorKey = key;
  for (const { win, display } of overlays.values()) {
    if (win.isDestroyed()) continue;
    const b = display.bounds;
    const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    const show = pointingDisplay ? pointingDisplay === display.id : inside;
    win.webContents.send('cursor', show ? { x: p.x - b.x, y: p.y - b.y } : null);
  }
}

// ---------- state ----------
let mode = 'idle', turnSeq = 0, history = [], currentScreens = [], clearPointTimer = null;
function setMode(m, hint = '') { mode = m; toOverlays('state', { mode: m, hint }); }

function showHint(text, ms = 2500) {
  setMode('idle', text);
  setTimeout(() => { if (mode === 'idle') setMode('idle'); }, ms);
}

function clearPoint() {
  clearTimeout(clearPointTimer);
  pointingDisplay = null; lastCursorKey = '';
  toOverlays('point-clear');
}

// ---------- capture ----------
async function captureScreens() {
  const cursor = screen.getCursorScreenPoint();
  const displays = screen.getAllDisplays();
  const cursorDisplay = screen.getDisplayNearestPoint(cursor);
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 2048, height: 1152 } });
  const ordered = [cursorDisplay, ...displays.filter(d => d.id !== cursorDisplay.id)];
  const shots = [];
  for (const d of ordered) {
    const src = sources.find(s => String(s.display_id) === String(d.id)) || (displays.length === 1 ? sources[0] : null);
    if (!src || src.thumbnail.isEmpty()) continue;
    const { width, height } = src.thumbnail.getSize();
    const sx = width / d.bounds.width, sy = height / d.bounds.height;
    const hasCursor = d.id === cursorDisplay.id;
    shots.push({
      display: d, width, height, hasCursor,
      cursorX: Math.round((cursor.x - d.bounds.x) * sx), cursorY: Math.round((cursor.y - d.bounds.y) * sy),
      url: 'data:image/jpeg;base64,' + src.thumbnail.toJPEG(72).toString('base64'),
    });
  }
  return shots;
}

function mapPoint(point, screens) {
  const shot = screens[(point.screen || 1) - 1] || screens[0];
  if (!shot) return null;
  const b = shot.display.bounds;
  const x = Math.max(4, Math.min(b.width - 4, point.x * b.width / shot.width));
  const y = Math.max(4, Math.min(b.height - 4, point.y * b.height / shot.height));
  return { displayId: shot.display.id, x, y, label: point.label };
}

// Converts an annotation from screenshot pixels to overlay-local DIPs.
function mapMark(mark, screens) {
  if (mark.kind === 'sketch') {
    const shot = screens.find(s => s.hasCursor) || screens[0];
    if (!shot) return null;
    const b = shot.display.bounds;
    return { ...mark, displayId: shot.display.id, anchorX: shot.cursorX * b.width / shot.width, anchorY: shot.cursorY * b.height / shot.height };
  }
  const shot = screens[(mark.screen || 1) - 1] || screens[0];
  if (!shot) return null;
  const b = shot.display.bounds, kx = b.width / shot.width, ky = b.height / shot.height;
  const out = { ...mark, displayId: shot.display.id };
  if ('x' in mark) { out.x = mark.x * kx; out.y = mark.y * ky; out.r = mark.r * (kx + ky) / 2; }
  else { out.x1 = mark.x1 * kx; out.y1 = mark.y1 * ky; out.x2 = mark.x2 * kx; out.y2 = mark.y2 * ky; }
  return out;
}

let clearMarksTimer = null;
function clearMarks() { clearTimeout(clearMarksTimer); toOverlays('marks-clear'); }

// ---------- push to talk ----------
const held = new Set();
const CTRL = [UiohookKey.Ctrl, UiohookKey.CtrlRight], ALT = [UiohookKey.Alt, UiohookKey.AltRight];
let listening = false, listenStartedAt = 0, capturePromise = null, cancelled = false;

function onKeyDown(e) {
  held.add(e.keycode);
  const ctrl = CTRL.some(k => held.has(k)), alt = ALT.some(k => held.has(k));
  if (!listening && ctrl && alt && held.size === 2) beginListening();
  else if (listening && ![...CTRL, ...ALT].includes(e.keycode)) { cancelled = true; endListening(); } // Ctrl+Alt+<key> shortcut, not us
}
function onKeyUp(e) {
  held.delete(e.keycode);
  if (listening && (CTRL.includes(e.keycode) || ALT.includes(e.keycode))) endListening();
}

async function beginListening() {
  listening = true; cancelled = false; listenStartedAt = Date.now();
  turnSeq++;
  toEngine('stop-speech'); clearPoint(); clearMarks();
  brain.interrupt().catch(() => {});
  brain.start().catch(() => {});
  setMode('listening');
  toEngine('rec-start');
}

function endListening() {
  if (!listening) return;
  listening = false;
  const tooShort = Date.now() - listenStartedAt < 250;
  toEngine('rec-stop', { cancel: cancelled || tooShort });
  if (cancelled || tooShort) { setMode('idle'); return; }
  setMode('thinking');
  capturePromise = captureScreens().catch(err => { log(`capture failed: ${err.message}`); return []; });
}

ipcMain.on('transcript', async (_e, { text, ms, error }) => {
  const turn = turnSeq;
  if (error) log(`stt: ${error}`);
  if (!text) { capturePromise = null; return mode === 'thinking' ? showHint(error ? 'mic or speech model not ready' : "didn't catch that") : null; }
  log(`heard (${ms}ms): ${text}`);
  const screens = (await capturePromise) || [];
  capturePromise = null;
  if (turn !== turnSeq) return;
  await runTurn(text, screens, turn);
});

async function runTurn(text, screens, turn) {
  currentScreens = screens;
  const parser = new StreamParser();
  const t0 = Date.now();
  let first = true;
  const emit = segs => {
    for (const s of segs) {
      if (turn !== turnSeq) return;
      if (first && s.text) { first = false; log(`first speakable chunk after ${Date.now() - t0}ms`); }
      toEngine('speak', { text: s.text, point: s.point ? mapPoint(s.point, screens) : null, marks: s.marks.map(m => mapMark(m, screens)).filter(Boolean), turn });
    }
  };
  try {
    const prompt = buildUserText(text, history.slice(-4), screens);
    const r = await brain.ask({ text: prompt, images: screens.map(s => s.url), onDelta: d => emit(parser.push(d)) });
    if (turn !== turnSeq) return;
    emit(parser.end());
    toEngine('speak-end');
    log(`answer (${r.status}, first token ${r.firstDeltaMs}ms, total ${r.totalMs}ms): ${r.text}`);
    history.push({ user: text, assistant: (r.text || '').replace(/\[POINT:[^\]]*\]/gi, '').trim() });
    history = history.slice(-8);
  } catch (err) {
    log(`turn failed: ${err.message}`);
    if (turn === turnSeq) { toEngine('stop-speech'); showHint('Codex error, see tray > Open log'); }
  }
}

ipcMain.on('seg-start', (_e, seg) => {
  if (seg.turn !== turnSeq) return;
  if (mode !== 'speaking') setMode('speaking');
  if (seg.point) {
    clearTimeout(clearPointTimer);
    pointingDisplay = seg.point.displayId; lastCursorKey = '';
    const o = overlays.get(seg.point.displayId);
    for (const [id, { win }] of overlays) if (id !== seg.point.displayId) win.webContents.send('point-clear');
    o?.win.webContents.send('point', { x: seg.point.x, y: seg.point.y, label: seg.point.label });
  }
  if (seg.marks?.length) {
    clearTimeout(clearMarksTimer);
    for (const m of seg.marks) overlays.get(m.displayId)?.win.webContents.send('mark', m);
  }
});
ipcMain.on('speech-done', () => {
  if (mode !== 'speaking') return;
  setMode('idle');
  clearTimeout(clearPointTimer);
  if (pointingDisplay) clearPointTimer = setTimeout(clearPoint, 2500);
  clearTimeout(clearMarksTimer);
  clearMarksTimer = setTimeout(clearMarks, 9000);
});
ipcMain.on('level', (_e, v) => toOverlays('level', v));
ipcMain.on('log', (_e, m) => log(`[engine] ${m}`));
ipcMain.on('engine-hello', e => e.sender.send('init', settings));
const progress = {};
ipcMain.on('engine-progress', (_e, { name, file, pct }) => {
  progress[`${name}:${file}`] = pct;
  const vals = Object.entries(progress).filter(([k]) => k.startsWith(name)).map(([, v]) => v);
  status[name] = `downloading ${Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)}%`;
  refreshTray();
});
ipcMain.on('engine-ready', (_e, { name, device }) => { status[name] = `ready (${device})`; refreshTray(); maybeSelftest(); });

// ---------- tray ----------
function refreshTray() {
  if (!tray) return;
  const allReady = /^ready/.test(status.codex) && /^ready/.test(status.stt) && /^ready/.test(status.tts);
  tray.setToolTip(allReady ? 'Cursor Buddy: hold Ctrl+Alt and talk' : `Cursor Buddy: Codex ${status.codex}, ears ${status.stt}, voice ${status.tts}`);
  const models = brain?.models?.length ? brain.models : [settings.model];
  const voices = [['af_heart', 'Heart (US F)'], ['af_bella', 'Bella (US F)'], ['am_michael', 'Michael (US M)'], ['am_fenrir', 'Fenrir (US M)'], ['bf_emma', 'Emma (UK F)'], ['bm_george', 'George (UK M)']];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: allReady ? 'Hold Ctrl+Alt and talk' : 'Warming up…', enabled: false },
    { label: `Codex: ${status.codex}`, enabled: false },
    { label: `Speech-to-text: ${status.stt}`, enabled: false },
    { label: `Voice: ${status.tts}`, enabled: false },
    { type: 'separator' },
    { label: 'Model', submenu: models.map(m => ({ label: m, type: 'radio', checked: m === settings.model, click: () => { settings.model = m; saveSettings(); brain.setModel(m); } })) },
    { label: 'Fast tier (uses more allowance)', type: 'checkbox', checked: settings.fast, click: i => { settings.fast = i.checked; brain.serviceTier = i.checked ? 'priority' : null; saveSettings(); } },
    { label: 'Voice', submenu: voices.map(([id, name]) => ({ label: name, type: 'radio', checked: id === settings.voice, click: () => { settings.voice = id; saveSettings(); toEngine('settings', { voice: id }); } })) },
    { label: 'Forget conversation', click: () => { history = []; } },
    { type: 'separator' },
    { label: 'Open log', click: () => require('electron').shell.openPath(logFile) },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

// ---------- self test ----------
let selftestStarted = false;
async function maybeSelftest() {
  if (!SELFTEST || selftestStarted || !/^ready/.test(status.stt) || !/^ready/.test(status.tts) || !/^ready/.test(status.codex)) return;
  selftestStarted = true;
  const result = { at: new Date().toISOString(), status: { ...status } };
  const engineResult = new Promise(r => ipcMain.once('selftest-result', (_e, d) => r(d)));
  toEngine('selftest');
  result.voiceLoop = await engineResult;
  const t0 = Date.now();
  const screens = await captureScreens();
  result.captureMs = Date.now() - t0;
  result.screens = screens.map(s => ({ width: s.width, height: s.height, hasCursor: s.hasCursor, bytes: s.url.length }));
  const parser = new StreamParser(); const segs = []; const t1 = Date.now(); let firstChunkMs = null;
  const r = await brain.ask({
    text: buildUserText(process.env.BUDDY_SELFTEST_Q || 'In one short sentence, what app is in front of me? Point at its title.', [], screens),
    images: screens.map(s => s.url),
    onDelta: d => { for (const s of parser.push(d)) { if (firstChunkMs == null) firstChunkMs = Date.now() - t1; segs.push(s); } },
  });
  segs.push(...parser.end());
  Object.assign(result, { model: brain.model, serviceTier: brain.serviceTier, firstTokenMs: r.firstDeltaMs, firstSpeakableMs: firstChunkMs, totalMs: r.totalMs, segments: segs.map(s => ({ ...s, mapped: s.point ? mapPoint(s.point, screens) : null, mappedMarks: s.marks.map(m => mapMark(m, screens)) })) });
  const out = path.join(ROOT, 'test-results', 'selftest.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  log(`selftest written to ${out}`);
  app.quit();
}

// ---------- boot ----------
app.whenReady().then(async () => {
  protocol.handle('app', req => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(ROOT, decodeURIComponent(pathname)));
    if (!file.startsWith(ROOT)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === 'media');

  brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, model: settings.model, serviceTier: settings.fast ? 'priority' : null, log });
  brain.start().then(() => { status.codex = `ready (${brain.model})`; refreshTray(); maybeSelftest(); })
    .catch(err => { status.codex = `error: ${err.message}`; log(status.codex); refreshTray(); });

  createEngine();
  if (!SELFTEST) {
    createOverlays();
    screen.on('display-added', createOverlays);
    screen.on('display-removed', createOverlays);
    screen.on('display-metrics-changed', createOverlays);
    setInterval(trackCursor, 16);
    tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png')));
    refreshTray();
    uIOhook.on('keydown', onKeyDown);
    uIOhook.on('keyup', onKeyUp);
    uIOhook.start();
  }
  log('Cursor Buddy started');
});

app.on('window-all-closed', e => e.preventDefault());
app.on('before-quit', () => { try { uIOhook.stop(); } catch {} brain?.stop(); });
