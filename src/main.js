// Cursor Buddy main process: overlays, push-to-talk hotkey, screen capture and
// the voice -> vision model -> voice + pointing loop.
const { app, BrowserWindow, screen, desktopCapturer, ipcMain, protocol, net, session, Tray, Menu, nativeImage, nativeTheme, shell, powerMonitor, globalShortcut, dialog, clipboard, ClipboardItem, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { spawn, execFile } = require('node:child_process');
const { uIOhook, UiohookKey } = require('uiohook-napi');
const { CodexBrain, backoffMs, findCodex } = require('./codex');
const { installCodex } = require('./codex-setup');
const { startUpdater } = require('./updater');
const { pick, routeTurn } = require('./brains');
const { HINTS, waitingHint, hintFor, micHint, turnFailureHint, usageLine, panelBounds, trayStatus, windowMaterial } = require('./status');
const { SYSTEM_PROMPT, buildUserText, StreamParser, cleanSpeech, responseText, numbered, regionMap, recallText, SUMMARIZE_HINT, REPLY_HINT } = require('./prompt');
const { createStore, createHistory, snapshotHistory, MAX_AGENT_FOLDERS } = require('./settings');
const { createHotkey } = require('./hotkey');
const { pathLength, inkThumbnail } = require('./ink');
const { busyGrid } = require('./overlay/layout');
const { mapPoint, mapMark, withCrop } = require('./mapping');
const { demoTimeline } = require('./overlay/motion');
const { holdActionSpeech, actionPoint, actionLabel, pillText, fireAt, classifyReply, createActLoop, actGoalText, planGoalText, lineCount } = require('./actions');
const { executionDecision, LEVELS, LEVEL_NAMES, riskOf, levelCommand, typeRefusal, splitTasks } = require('./policy');
const { MODES, MODE_IDS, modeFor, modeCommand } = require('./modes');
const { createInput, pasteText, winText } = require('./input');
const { findClaude } = require('./claude');
const { localTarget, validateLocalEndpoint, probeLocalModel } = require('./local-model');
const { AgentManager, BACKENDS: AGENT_BACKENDS, claudeModel, ENDED: AGENT_ENDED, WAITING: AGENT_WAITING, followUpSpec, validateAgentFolder, allowedAgentFolder, firstSentences, reviewIntent, agentIntent, statusSpeech, gitDiff, reviewText } = require('./agents');
const { reviewTask, reviewSpeech, reviewNote } = require('./agent-review');
const { prepareWorktree, worktreeChanges, removeWorktree, mergeWorktree, mergeSpeech } = require('./worktree');
const snapshots = require('./snapshot');
const { teachIntent, isHowTo, teachCommand, createLesson, frameDiff, grayscale, shouldAutoCheck, AUTO } = require('./teach');
const vault = require('./vault');
const { createEventLog, categorize, redactLog, localDate, diagnosticsAllowed } = require('./events');
const { aggregate, weeklyRollup, sampleEvents } = require('./insights');
const { zip } = require('./zip');
const { drawingCommand, reminderIntent, cancelReminderIntent, reminderSpeech, reminderLine, clipboardIntent, summarizeIntent, replyIntent, recallIntent, ruleIntent, correctionIntent, declineIntent, reaskIntent } = require('./intents');
const { createReminders } = require('./reminders');
const { selfCheck } = require('./selfcheck');
const { createLearned, snapshotLearned, pickLearned, learnedBlock, appFrom, promote, mergeTarget, recipeFrom, recipeUpdate, shotsToPrune, credentialValue, pendingStep, replacedRight } = require('./learned');

const ROOT = path.join(__dirname, '..');
const SELFTEST = process.argv.includes('--selftest');
const SNAPSHOT = process.argv.includes('--snapshot');
// Dev and the packaged exe share settings, logs and the model cache.
app.setPath('userData', path.join(app.getPath('appData'), 'cursor-buddy'));
const OUT = path.join(app.isPackaged ? app.getPath('userData') : ROOT, 'test-results');
const logFile = path.join(app.getPath('userData'), 'buddy.log');
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(logFile, line + '\n'); } catch {}
}

// A bug in one handler must not take Buddy down, or leave it holding the mouse, Enter or Esc: log it and let go.
process.on('uncaughtException', err => {
  log(`uncaught exception: ${err?.stack || err}`);
  try { setInk(false); abortAct('error'); } catch {}
});
process.on('unhandledRejection', err => log(`unhandled rejection: ${err?.stack || err}`));

// A second instance quits before booting anything; the first one hears about it.
const primary = SELFTEST || SNAPSHOT || app.requestSingleInstanceLock();
if (!primary) app.quit();
else {
  // buddy.log starts over past 5 MB; the one before it is kept as buddy.log.1.
  try { if (fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, `${logFile}.1`); } catch {}
  // Every window shows Buddy's own pages only: no navigating away, no new windows, no webviews.
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (e, url) => { if (!url.startsWith('app://buddy/')) { e.preventDefault(); log('navigation blocked'); } });
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', e => e.preventDefault());
  });
  protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
  app.commandLine.appendSwitch('enable-unsafe-webgpu');
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  app.on('second-instance', () => { log('second instance -> panel'); if (panel) showPanel(); });
}

let engine, tray, brain, store, history, ptt, panel, panelLoaded, input, agents, reminders, learned, engineHello = false, quitting = false;
const overlays = new Map(); // displayId -> { win, display }
// Visible version: package version plus the git commit it runs from (read from .git, no child process).
function buildVersion() {
  let hash = '';
  try {
    const git = path.join(__dirname, '..', '.git'), head = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim();
    const ref = head.startsWith('ref: ') ? head.slice(5) : null;
    hash = ref ? (fs.existsSync(path.join(git, ref)) ? fs.readFileSync(path.join(git, ref), 'utf8')
      : (fs.readFileSync(path.join(git, 'packed-refs'), 'utf8').split('\n').find(l => l.endsWith(' ' + ref)) || '')) : head;
  } catch {}
  hash = hash.trim().slice(0, 7);
  return `v${app.getVersion()}${hash ? ` (${hash})` : ''}`;
}
const status = { version: buildVersion(), codex: 'starting', codexDetail: '', stt: 'loading', tts: 'loading', sttPct: 0, ttsPct: 0, device: '', models: [], voices: [], usage: '', vault: '' };

// ---------- windows ----------
// revive: brings a window whose renderer died back (at most 3 times a minute, so a crash loop ends).
const revivals = {};
function logConsole(win, name, revive) {
  win.webContents.on('console-message', e => { if (e.level === 'error' && !/onnxruntime/.test(e.message)) log(`[${name} console] ${e.message}`); });
  win.webContents.on('render-process-gone', (_e, d) => {
    log(`[${name}] renderer gone: ${d.reason}`);
    if (quitting || d.reason === 'clean-exit') return;
    const now = Date.now(), recent = (revivals[name] || []).filter(t => now - t < 60_000);
    revivals[name] = [...recent, now];
    if (recent.length >= 3) return log(`[${name}] died ${recent.length + 1} times in a minute, not restarting it`);
    setTimeout(() => { if (!quitting) { log(`[${name}] restarting`); revive(); } }, 500);
  });
}

function createEngine() {
  engine = new BrowserWindow({
    show: false, width: 400, height: 300,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
  });
  engine.loadURL('app://buddy/src/engine/engine.html');
  logConsole(engine, 'engine', reviveEngine);
}
// The speech models load again; until then the hotkey says so instead of listening into nothing.
function reviveEngine() {
  if (engine && !engine.isDestroyed()) engine.destroy();
  engineHello = false; status.stt = 'loading'; status.tts = 'loading';
  if (listening) { cancelled = true; endListening(); }
  statusChanged();
  createEngine();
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
    logConsole(win, 'overlay', createOverlays);
    win.webContents.on('did-finish-load', () => { win.webContents.send('settings', overlaySettings(store.get())); win.webContents.send('state', buddyState()); win.webContents.send('lesson', lessonInfo()); });
    win.once('ready-to-show', () => { win.setBounds(display.bounds); win.showInactive(); });
    overlays.set(display.id, { win, display });
  }
  setInk(false); // new windows start click-through
}

// Windows can leave a topmost window under ordinary ones with its topmost flag still set (seen live: the overlay
// at z-rank 31 behind every app, back on top after one SetWindowPos). Ask again on a slow timer and at every press.
function raiseOverlays() {
  for (const { win } of overlays.values()) if (!win.isDestroyed()) { win.setAlwaysOnTop(false); win.setAlwaysOnTop(true, 'screen-saver'); }
}

// Tracer: while listening the overlays take the mouse so a left-drag draws user ink instead of
// reaching the app beneath (focusable:false keeps the foreground window). Off on every exit path.
let inkOn = false, inkWatchdog = null, currentInk = null; // currentInk: strokes of this press until capture
function setInk(on) {
  clearTimeout(inkWatchdog);
  for (const { win } of overlays.values()) if (!win.isDestroyed()) win.setIgnoreMouseEvents(!on);
  toOverlays('ink-mode', { on });
  if (on) inkWatchdog = setTimeout(() => { log('ink watchdog'); setInk(false); }, 120_000);
  if (on !== inkOn) log(on ? 'ink on' : 'ink off');
  inkOn = on;
}
ipcMain.on('ink-stroke', (e, { points } = {}) => {
  const displayId = [...overlays].find(([, o]) => !o.win.isDestroyed() && o.win.webContents.id === e.sender.id)?.[0];
  if (!currentInk || displayId == null || !Array.isArray(points) || pathLength(points) < 6) return; // late, unknown or a stray click
  currentInk.push({ displayId, points });
  log(`ink stroke: ${points.length} points on display ${displayId}`);
});

// Scale, work-area or rotation changes: move the existing windows so a turn keeps its pointer and marks.
function updateOverlayBounds() {
  for (const display of screen.getAllDisplays()) {
    const o = overlays.get(display.id);
    if (!o || o.win.isDestroyed()) return createOverlays();
    o.display = display; o.win.setBounds(display.bounds);
  }
}

// Control panel: frameless, next to the tray icon, hides on blur. Window backgrounds match tokens.css --bg.
const PANEL_W = 400, PANEL_H = 640;
const windowBg = () => (nativeTheme.shouldUseDarkColors ? '#141414' : '#F2F2F2');
// The panel sits on mica where Windows 11 has it (the page then makes --bg translucent), else on the solid
// background. Onboarding, a framed window, keeps the solid background (SPEC §9.4 as built).
const MATERIAL = windowMaterial(process.platform, os.release(), SNAPSHOT);
const materialOptions = () => (MATERIAL === 'none' ? { backgroundColor: windowBg() } : { backgroundMaterial: MATERIAL, backgroundColor: '#00000000' });
const sendMaterial = win => win.webContents.on('did-finish-load', () => win.webContents.send('material', MATERIAL !== 'none'));
let panelHiddenAt = 0, pickingFolder = false;
function createPanel() {
  panel = new BrowserWindow({
    width: PANEL_W, height: PANEL_H, frame: false, resizable: false, skipTaskbar: true, show: false, alwaysOnTop: true,
    ...materialOptions(), webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  log(`panel material: ${MATERIAL} (${os.release()})`);
  sendMaterial(panel);
  panelLoaded = new Promise(r => panel.webContents.once('did-finish-load', r));
  panel.loadURL('app://buddy/src/panel/panel.html');
  logConsole(panel, 'panel', () => panel.webContents.reload());
  panel.on('blur', () => { if (!SNAPSHOT && !pickingFolder) { panel.hide(); panelHiddenAt = Date.now(); } });
  panel.on('close', e => { if (!quitting) { e.preventDefault(); panel.hide(); } });
}
// Onboarding: first-run checklist. Normal window; closing destroys it.
let onboarding = null, onboardingShownForCodex = false, loginPoll = null;
function openOnboarding() {
  if (onboarding && !onboarding.isDestroyed()) { onboarding.show(); onboarding.focus(); return onboarding; }
  onboarding = new BrowserWindow({
    width: 560, height: 640, center: true, title: 'Welcome to Cursor Buddy', resizable: false, autoHideMenuBar: true,
    show: false, backgroundColor: windowBg(), icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  onboarding.loaded = new Promise(r => onboarding.webContents.once('did-finish-load', r));
  onboarding.loadURL('app://buddy/src/onboarding/onboarding.html');
  logConsole(onboarding, 'onboarding', () => onboarding?.webContents.reload());
  onboarding.once('ready-to-show', () => onboarding?.show());
  onboarding.on('closed', () => { onboarding = null; clearInterval(loginPoll); loginPoll = null; });
  // While signed out, keep rechecking so a sign-in from any terminal is picked up.
  loginPoll = setInterval(() => { if (status.codex === 'signed-out') recheckCodex(); }, 5000);
  log('onboarding shown');
  return onboarding;
}
// Runs a command in a visible console window and resolves when that window closes.
function runInTerminal(title, command) {
  return new Promise(resolve => {
    log(`terminal: ${command}`);
    const child = spawn('cmd.exe', ['/c', 'start', `"${title}"`, '/wait', 'cmd', '/c', command], { detached: false, windowsHide: false, windowsVerbatimArguments: true });
    child.on('error', err => { log(`terminal failed: ${err.message}`); resolve(); });
    child.on('exit', () => resolve());
  }).then(() => recheckCodex());
}

// tab: 'home' | 'tasks' | 'insights' | 'settings' (the tray's Tasks…, Insights… and Settings…).
function showPanel(tab) {
  if (typeof tab === 'string') panel.webContents.send('panel-tab', tab);
  const tb = tray && !tray.isDestroyed() ? tray.getBounds() : null;
  const area = screen.getDisplayNearestPoint(tb && tb.width ? { x: tb.x, y: tb.y } : screen.getCursorScreenPoint()).workArea;
  panel.setBounds(panelBounds(tb, area, PANEL_W, Math.min(PANEL_H, area.height - 16))); // tabs scroll on short screens
  panel.show(); panel.focus();
  refreshUsage();
}
function togglePanel() {
  if (panel.isVisible()) return panel.hide();
  if (Date.now() - panelHiddenAt < 300) return; // this click is what blurred it
  showPanel('home');
}
let usageAt = 0;
function refreshUsage() {
  if (status.codex !== 'ready' || Date.now() - usageAt < 60_000) return Promise.resolve();
  usageAt = Date.now();
  return brain.rateLimits().then(r => { status.usage = usageLine(r); statusChanged(); });
}

const toOverlays = (channel, data) => { for (const { win } of overlays.values()) if (!win.isDestroyed()) win.webContents.send(channel, data); };
const toEngine = (channel, data) => engine && !engine.isDestroyed() && engine.webContents.send(channel, data);
// Soft sound cues (SPEC §9.6): never with Sounds off or in a mode without voice (Focus).
function earcon(name) { const s = store.get(); if (s.sounds && modeFor(s.mode).voice) toEngine('earcon', name); }
const broadcast = (channel, data) => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, data); };
function statusChanged() { refreshTray(); broadcast('status', { ...status }); maybeSnapshot(); maybeSelftest(); }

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
let firstTurnDone = false;
// turnApp: the app in front at the latest press (SPEC §11.2; key '' = unknown). The title is never kept.
let turnApp = { key: '', name: '' };
let mode = 'idle', turnSeq = 0, currentScreens = [], clearPointTimer = null, modeHint = '', hintBlocked = false;
function setMode(m, hint = '', blocked = false) { mode = m; modeHint = hint; hintBlocked = blocked && !!hint; pushState(); if (m === 'idle' && agentNews.length) setTimeout(flushAgentNews, 1500); }
// What the overlay needs to pick the buddy's face: the turn's mode plus what Buddy is doing besides.
function buddyState() {
  return {
    mode, hint: modeHint, blocked: hintBlocked,
    acting: ['executing', 'settling', 'observing'].includes(act.state) || (act.state === 'awaiting' && act.action?.decision !== 'ask'),
    awaiting: act.state === 'awaiting' && act.action?.decision === 'ask',
    teaching: lesson.state !== 'off',
    agents: boardCounts().running, board: boardCounts(),
  };
}
function pushState() { toOverlays('state', buddyState()); }
function caption(role, text, append = false, hold = 0) { if (text && overlaySettings(store.get()).captions) toOverlays('caption', { role, text, append, ...(hold && { hold }) }); }
// What the overlays draw from the settings: Focus mode forces captions on (it has no voice).
const overlaySettings = s => ({ captions: s.captions || s.mode === 'focus', alwaysShow: s.alwaysShow, access: s.access, mode: s.mode, badge: modeFor(s.mode).badge, motion: modeFor(s.mode).motion, buddyStyle: s.buddyStyle, boardVisible: modeFor(s.mode).boardVisible });

// The one way into the event log (src/events.js keeps only whitelisted counts and enums per type, so labels
// and text in `data` never reach it). audit also logs; track only records (it is already logged elsewhere).
let eventLog = null;
const track = (type, data) => { eventLog?.record(type, data); };
function audit(type, data) {
  if (type === 'level') log(`access: ${data.from} -> ${data.to} (${data.by})`);
  else if (type === 'mode') log(`mode: ${data.from} -> ${data.to} (${data.by})`);
  else if (type === 'action') log(`action ${data.outcome}${data.why ? ` (${data.why})` : ''}: ${data.label || data.kind}`);
  else log(`${type}: ${JSON.stringify(data)}`);
  track(type, data);
}

// One 'turn' event per answered turn: latencies from the key release (or the turn's start when no one
// spoke), counts of what it drew, and a coarse category of what was asked. Recorded once its speech is done.
let turnStat = null, voiceStat = null, releasedAt = 0;
function beginTurnStat(turn, kind, extra = {}) {
  flushTurnStat();
  const s = store.get();
  turnStat = { turn, kind, start: Date.now(), mode: s.mode, access: s.access, points: 0, marks: 0, ...extra };
}
function flushTurnStat() {
  const t = turnStat; turnStat = null;
  if (!t?.ended) return null;
  const ev = { transcriptMs: t.transcriptMs, firstTokenMs: t.firstTokenMs, firstAudioMs: t.firstAudioMs, totalMs: t.totalMs, model: t.model, mode: t.mode, access: t.access, points: t.points, marks: t.marks, ...(t.marksDropped && { marksDropped: t.marksDropped }), category: t.category, kind: t.kind, failed: !!t.failed,
    brain: t.brain || 'talk', escalated: !!t.escalated, ...(t.cancelled && { cancelled: true }), ...(t.escalated && { bridgeAudioMs: t.firstAudioMs, deepFirstAudioMs: t.deepFirstAudioMs }) };
  const ms = v => (v == null ? '-' : `${v}ms`);
  log(t.escalated ? `turn escalated: bridge ${ms(t.firstAudioMs)}, deep ${t.model} first audio ${ms(t.deepFirstAudioMs)}` : `turn ${ev.brain} ${t.model} first audio ${ms(t.firstAudioMs)}`);
  track('turn', ev);
  return ev;
}

// blocked: an error or a refusal; the buddy shows its red 'unavailable' disc and the hint a red rule.
function showHint(text, ms = 2500, blocked = false) {
  if (blocked) earcon('error');
  setMode('idle', text, blocked);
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
  const strokes = currentInk || []; currentInk = null; // strokes arriving after this are ignored
  if (strokes.length) track('feature', { name: 'ink' });
  const ordered = [cursorDisplay, ...displays.filter(d => d.id !== cursorDisplay.id)];
  const shots = [];
  for (const d of ordered) {
    const src = sources.find(s => String(s.display_id) === String(d.id)) || (displays.length === 1 ? sources[0] : null);
    if (!src || src.thumbnail.isEmpty()) continue;
    const { width, height } = src.thumbnail.getSize();
    const sx = width / d.bounds.width, sy = height / d.bounds.height;
    const hasCursor = d.id === cursorDisplay.id;
    const mine = strokes.filter(s => s.displayId === d.id).map(s => s.points);
    const inked = mine.length ? inkThumbnail(src.thumbnail, mine, d.bounds, nativeImage) : null; // overlays are content-protected, so burn the ink in
    shots.push({
      display: d, width, height, hasCursor,
      cursorX: Math.round((cursor.x - d.bounds.x) * sx), cursorY: Math.round((cursor.y - d.bounds.y) * sy),
      url: 'data:image/jpeg;base64,' + (inked ? inked.image : src.thumbnail).toJPEG(72).toString('base64'),
      ...(inked && { ink: inked.ink }),
    });
    Object.defineProperty(shots[shots.length - 1], 'image', { value: src.thumbnail }); // for the busy grid (not enumerable: never serialized)
  }
  return shots;
}

let clearMarksTimer = null;
// Drawings that outlive their answer (SPEC §10.7). marksTurn: the turn whose marks are up (null: none); held: a
// confirmed press dimmed them until the transcript says what to do; kept: Learner mode keeps them up after the
// answer (no 9 s fade) until the user moves on; pinned ("keep it") ones the overlay keeps until a clear-all.
const KEEP_MS = 10 * 60_000;
let marksTurn = null, marksHeld = false, marksKept = false, keepTimer = null, pinTimer = null, lastDrawing = null;
function clearMarks(all = false) {
  clearTimeout(clearMarksTimer); clearTimeout(keepTimer);
  if (marksHeld) log('marks: held, then cleared');
  marksTurn = null; marksHeld = false; marksKept = false;
  if (all) { clearTimeout(pinTimer); pinTimer = null; }
  toOverlays('marks-clear', all ? { all: true } : undefined);
  syncWatch();
}
// A confirmed press: the marks dim to 55 % and stop fading while the user talks.
function holdMarks() { clearTimeout(clearMarksTimer); clearTimeout(keepTimer); marksHeld = true; toOverlays('marks-hold'); log('marks: held (press)'); }
// A press that came to nothing (too short, cancelled, no words): the marks come back as they were.
function unholdMarks() {
  if (!marksHeld) return;
  marksHeld = false; toOverlays('marks-unhold'); log('marks: restored');
  if (marksTurn != null) afterSpeechMarks();
}
// The answer is over: marks fade 9 s later, or in Learner mode stay up (10 minutes at most) until the user moves on.
function afterSpeechMarks() {
  clearTimeout(clearMarksTimer); clearTimeout(keepTimer);
  if (!modeFor(store.get().mode).keepMarks) { marksKept = false; clearMarksTimer = setTimeout(clearMarks, 9000); }
  else if (marksTurn != null) { marksKept = true; keepTimer = setTimeout(clearMarks, KEEP_MS); }
  syncWatch();
}
// The transcript of a press that held marks is not a drawing command: a new question clears them as before; in
// Learner mode they stay (at 100 %) until the new answer's first marks arrive.
function settleHeld() {
  if (!marksHeld) return;
  if (modeFor(store.get().mode).keepMarks && marksTurn != null) { marksHeld = false; toOverlays('marks-unhold'); log('marks: held, kept up for Learner'); afterSpeechMarks(); }
  else clearMarks();
}
// "keep it": the live marks are pinned (max 8) for 10 minutes; "clear it" or a new "keep it" ends them sooner.
function pinMarks() {
  const any = marksTurn != null;
  marksHeld = false; marksKept = false; marksTurn = null; clearTimeout(clearMarksTimer); clearTimeout(keepTimer); syncWatch();
  if (!any) { toOverlays('marks-unhold'); return say(HINTS.nothingKeep); }
  toOverlays('marks-pin'); log('marks: pinned');
  clearTimeout(pinTimer); pinTimer = setTimeout(() => { pinTimer = null; toOverlays('marks-clear', { all: true }); }, KEEP_MS);
  setMode('idle');
}
// "show me again": the last turn that drew, re-queued as it was spoken (fresh ids, same staged timing): no model
// call, no screenshot. Focus mode shows the captions only (the engine is muted there).
function replayDrawing(turn) {
  clearMarks(); clearPoint();
  if (!lastDrawing) return say(HINTS.nothingAgain);
  let n = 0;
  const fresh = v => v && { ...v, id: `${turn}.r${++n}` };
  log(`replay: ${lastDrawing.length} segments, ${lastDrawing.reduce((k, d) => k + d.marks.length + (d.point ? 1 : 0), 0)} visuals`);
  for (const d of lastDrawing) toEngine('speak', { text: d.text, point: fresh(d.point), marks: d.marks.map(fresh), turn });
  toEngine('speak-end', { turn });
}

// Empty space (SPEC §10.6): each shot's busy grid, sent once per turn per display in overlay DIPs, so labels and
// diagram cards keep off the screen's own text. Runs after the request went out (off the first-audio path).
let spaceTurn = null;
function sendSpace(screens, turn) {
  if (spaceTurn === turn) return;
  spaceTurn = turn;
  for (const shot of screens) {
    if (!shot.image) continue;
    const t0 = Date.now(), grid = busyGrid(shot.image.toBitmap(), shot.width, shot.height, { cell: 16, bgra: true });
    const k = shot.display.bounds.width / shot.width;
    overlays.get(shot.display.id)?.win.webContents.send('space', { ...grid, cell: grid.cell * k }); // (none in --selftest: computed and logged only)
    log(`space: display ${shot.display.id} ${grid.cols}x${grid.rows} cells, ${grid.bits.reduce((a, b) => a + b, 0)} busy, ${Date.now() - t0}ms`);
  }
}

// ---------- push to talk ----------
const HOTKEY_LABELS = { 'ctrl-alt': 'Ctrl+Alt', 'right-alt': 'Right Alt', 'ctrl-space': 'Ctrl+Space' };
// The mic starts on press, but the current answer is only cut off once the press is a real
// push-to-talk (held 250 ms with no other key), so Ctrl+Alt+<key> shortcuts and AltGr leave it alone.
const CONFIRM_MS = 250, THINKING_LIMIT_MS = 90_000;
let listening = false, listenStartedAt = 0, capture = null, cancelled = false, tookOver = false, resumeMode = 'idle';
let takeOverTimer = null, thinkingTimer = null, ducked = false;

async function beginListening() {
  const hint = hintFor(status, store.get());
  if (hint) { log(`not ready: ${hint}`); setInk(false); showHint(hint, 2500, !waitingHint(hint)); return; }
  raiseOverlays();
  setInk(act.state !== 'executing'); // never ink while Buddy drives the mouse
  currentInk = []; // from the press itself, so a quick stroke before takeOver still counts
  listening = true; cancelled = false; tookOver = false; listenStartedAt = Date.now();
  resumeMode = mode;
  ducked = mode === 'speaking'; // barge-in: Buddy gets quieter at once, and stops if the press is confirmed
  if (ducked) toEngine('duck');
  brain.start().catch(() => {});
  if (store.get().learning) input.app(5000); // read only; starts the input helper now so the read at release is quick
  setMode('listening');
  toEngine('rec-start');
  clearTimeout(takeOverTimer); takeOverTimer = setTimeout(takeOver, CONFIRM_MS);
}

// Confirmed press: a new turn begins and the previous answer stops.
function takeOver() {
  if (!listening || tookOver) return;
  tookOver = true;
  turnSeq++;
  // An action that would run on its own (Autopilot, an approved plan) never runs while the user talks: the press stops it.
  const unasked = act.action && act.action.decision !== 'ask';
  if (act.state === 'proposed' && !unasked) awaitApproval(); // its speech was just cut off; the reply is judged on its transcript
  else if (act.active() && (act.state !== 'awaiting' || unasked)) abortAct('hotkey press');
  toEngine('stop-speech'); ducked = false; clearPoint(); holdMarks(); toOverlays('caption-clear'); clearResultCard();
  earcon('listen-start');
  endDeep();
  brain.interrupt().catch(() => {});
}

function endListening() {
  setInk(false); // before capture, so a stroke still being drawn is finished and sent
  if (!listening) return;
  listening = false;
  clearTimeout(takeOverTimer);
  const tooShort = Date.now() - listenStartedAt < CONFIRM_MS;
  if (cancelled || tooShort) { if (ducked) { ducked = false; toEngine('unduck'); } toEngine('rec-stop', { cancel: true }); if (tookOver) { toOverlays('ink-clear'); unholdMarks(); } setMode(tookOver ? 'idle' : resumeMode); return; }
  takeOver();
  earcon('listen-end');
  const turn = turnSeq;
  releasedAt = Date.now();
  toEngine('rec-stop', { cancel: false, turn });
  setMode('thinking');
  capture = { turn, promise: captureScreens().catch(err => { log(`capture failed: ${err.message}`); return []; }), app: store.get().learning ? input.app() : null };
  clearTimeout(thinkingTimer);
  thinkingTimer = setTimeout(() => {
    if (turn !== turnSeq || mode !== 'thinking') return;
    log('turn watchdog: no answer in time');
    toOverlays('ink-clear');
    turnSeq++; // drop whatever this turn produces later
    brain.interrupt().catch(() => {});
    showHint(HINTS.tooLong);
  }, THINKING_LIMIT_MS);
}

ipcMain.on('transcript', async (_e, { text, ms, error, micError, silent, turn }) => {
  if (error) log(`stt: ${error}`);
  if (micError) { listening = false; clearTimeout(takeOverTimer); if (ducked) { ducked = false; toEngine('unduck'); } setInk(false); toOverlays('ink-clear'); unholdMarks(); return showHint(micHint(micError) || HINTS.noMic, 2500, true); }
  if (turn !== turnSeq) return; // a recording from before the latest press
  let movedOn = false; // the user went past a proposed action: that is the correction already
  if (!text) { toOverlays('ink-clear'); unholdMarks(); return mode === 'thinking' ? showHint(error ? HINTS.waking : silent ? HINTS.micSilent : HINTS.missed, 2500, !!error) : null; }
  recordRequest(turn, text);
  log(`heard (${ms}ms): ${text}`);
  voiceStat = { turn, transcriptMs: ms, start: releasedAt || Date.now() - (ms || 0), category: categorize(text) };
  caption('user', text);
  // Drawing commands (SPEC §10.7), local: no model call. Not while an action waits for its yes or no; during a
  // lesson "next" and "that's enough" keep their lesson meaning. "again" replays only the latest answer's drawing
  // and "next" only moves on from drawings that stay up (Learner, "keep it"); otherwise both are questions.
  if (act.state !== 'awaiting') {
    const local = drawingCommand(text, { lesson: lesson.active(), replayable: !!lastDrawing, persistent: marksKept || !!pinTimer });
    if (local) {
      log(`drawings: ${local}`); toOverlays('ink-clear');
      if (local === 'keep') return pinMarks();
      if (local === 'replay') return replayDrawing(turn);
      clearMarks(local === 'clear'); if (local === 'clear') clearPoint();
      return setMode('idle');
    }
  }
  settleHeld();
  if (act.state === 'awaiting') {
    const reply = classifyReply(text);
    const early = listenStartedAt < actProposedAt; // the press began before the proposal was shown: not an answer to it
    log(`reply to "${act.action.label}": ${reply}${early ? ' (press began before the proposal, not counted as yes)' : ''}`);
    if (reply === 'approve' && !early) return approveAction('voice');
    track('action', { outcome: 'rejected', by: reply === 'reject' ? 'voice' : 'moved-on', kind: act.action.kind, risky: !!act.action.risk?.risky, access: store.get().access });
    const skip = reply === 'reject' && act.action.kind === 'task' && taskQueue.length; // "no" to one task of a batch: offer the next
    const proposed = act.action, from = { ask: act.goal, wrong: proposed.label, app: (act.app || turnApp).key, screens: currentScreens, turn: lastAnswer?.turn, correcting: lastAnswer?.correcting };
    act.dispatch('reject'); endAct(); loopTrouble('reject');
    movedOn = reply === 'other';
    // Not a correction (SPEC §11.14): a yes from a press that began before the offer, a polite decline ("no thanks",
    // "maybe later"), or something routed elsewhere (remember, a reminder, a rule, a level or mode switch, recall).
    const routed = vault.rememberIntent(text) || reminderIntent(text) || cancelReminderIntent(text) || ruleIntent(text) || levelCommand(text) || modeCommand(text) || recallIntent(text);
    if (proposed.kind !== 'level' && reply !== 'approve' && !declineIntent(text) && !routed) noteCorrection(reply === 'reject' ? 'reject' : 'moved-on', from, reply === 'reject' ? correctionIntent(text)?.right || '' : text);
    if (skip) return offerNextTask('Okay, skipped.');
    taskQueue = [];
    if (reply === 'reject') return say(HINTS.cancelled);
  }
  if (capture?.turn === turn && capture.app) { // at most 300 ms after the release, usually long done by now
    const was = turnApp.key;
    turnApp = appFrom(await capture.app, turnApp, process.pid);
    if (turnApp.key !== was) log(`app: ${turnApp.key || '-'}`);
    if (turn !== turnSeq) return;
  }
  const level = levelCommand(text), newMode = level ? null : modeCommand(text);
  if (level) { toOverlays('ink-clear'); return voiceLevel(level); }
  if (newMode) { toOverlays('ink-clear'); setBuddyMode(newMode, 'voice'); return say(`${MODES[newMode].name} mode.`); }
  const fact = vault.rememberIntent(text);
  if (fact) { toOverlays('ink-clear'); return rememberFact(fact); }
  const rule = learningOn() ? ruleIntent(text, turnApp.name, { asked: answeredAsk() }) : null;
  if (rule) { toOverlays('ink-clear'); return saveRule(rule); }
  if (cancelReminderIntent(text)) { toOverlays('ink-clear'); return cancelReminder(null, 'voice'); }
  const reminder = reminderIntent(text);
  if (reminder) { toOverlays('ink-clear'); return addReminder(reminder); }
  const recall = recallIntent(text);
  if (recall) { toOverlays('ink-clear'); return recallTurn(text, recall, turn); }
  if (reviewIntent(text)) { toOverlays('ink-clear'); return reviewLastAgent(text, turn); }
  const agentCmd = agentIntent(text, { recent: agentFocused() });
  if (agentCmd) { toOverlays('ink-clear'); return agentCommand(agentCmd); }
  const screens = capture?.turn === turn ? await capture.promise : [];
  if (turn !== turnSeq) return;
  if (lesson.active()) return teachTurn(text, screens, turn);
  const goal = teachIntent(text) || (modeFor(store.get().mode).lessonOnHowTo && isHowTo(text) ? text : null);
  if (goal) { log(`lesson start: ${goal}`); sessionCount('lessons'); track('feature', { name: 'lesson' }); return lessonEvent('start', { goal }, { said: text, screens, turn }); }
  const opts = await helperOpts(text);
  const correction = learningOn() ? correctionSignal(text, movedOn) : null;
  await runTurn(text, screens, turn, 'answer', correction ? { ...opts, correction } : opts);
});

// Everyday helpers that ride on a normal turn: the clipboard (read only when asked about), a reply draft, a
// summary of the screen (its caption stays up longer).
const SUMMARY_HOLD_MS = 20_000;
async function helperOpts(text) {
  if (clipboardIntent(text)) {
    const clip = await clipboard.readText().catch(() => '');
    log(`clipboard: read ${clip.length} chars for this turn`);
    track('feature', { name: 'clipboard' });
    return { clipboard: clip, clipboardLines: lineCount(clip) };
  }
  if (replyIntent(text)) { track('feature', { name: 'draft' }); return { hint: REPLY_HINT }; }
  if (summarizeIntent(text)) { track('feature', { name: 'summarize' }); return { hint: SUMMARIZE_HINT, captionHold: SUMMARY_HOLD_MS }; }
  return {};
}

// mode 'act' / 'act-plan': `text` is the act loop's goal text (actGoalText / planGoalText) instead of what the
// user said; opts.goal is the goal of an act loop this turn starts. Teach modes pass the lesson as opts.lesson.
// Helpers (helperOpts) pass opts.clipboard / clipboardLines, opts.hint and opts.captionHold.
const historySession = require('node:crypto').randomUUID();
const historyId = turn => `${historySession}:${turn}`;
const modelTurns = new Map();
function recordRequest(turn, user) {
  if (history.list().some(h => h.id === historyId(turn))) return;
  history.add({ id: historyId(turn), user, assistant: '', status: 'pending' });
  broadcast('history', history.list());
}
function recordResponse(turn, patch) {
  const row = history.update(historyId(turn), patch);
  if (row) broadcast('history', history.list());
  return row;
}
let captionHold = null; // {turn, ms}: this turn's captions stay up ms after it goes quiet
// opts.brain: 'think' sends the turn to the thinker (an act step after trouble, or opts.escalated: the thinker's
// answer after talk said [DEEP]; it reuses the turn's number, stats and captions).
async function runTurn(text, screens, turn, mode = 'answer', opts = {}) {
  currentScreens = screens;
  const request = mode === 'act' || mode === 'act-plan' ? `(continuing) ${opts.goal ?? act.goal}` : mode === 'review' || mode === 'recall' ? opts.said || `(${mode})` : text || `(${mode})`;
  recordRequest(turn, request);
  let finishModel;
  const completed = new Promise(resolve => { finishModel = resolve; });
  modelTurns.set(turn, completed);
  let saved = false;
  const bridge = opts.escalated ? history.list().find(h => h.id === historyId(turn))?.raw || '' : '';
  const saveAnswer = (raw, status, error) => {
    const full = [bridge, raw].filter(Boolean).join('\n');
    return recordResponse(turn, { assistant: responseText(full), raw: full, status, ...(error && { error }) });
  };
  let offered = false, offeredLabel = ''; // an action went to the engine, to be proposed when its segment plays
  const settingsNow = store.get(), buddyMode = modeFor(settingsNow.mode);
  const role = opts.brain === 'think' ? 'think' : 'talk', use = brainFor(role, settingsNow);
  const canDeep = !opts.escalated && routeTurn({ mode, escalate: true, deepOn: deepOn(settingsNow) }) === 'think';
  if (mode === 'answer' && !opts.escalated) taskQueue = []; // a new request: tasks of an earlier batch are no longer offered
  const parser = new StreamParser({ maxTasks: mode === 'answer' ? buddyMode.maxTasks : 1, deep: canDeep }); // Dev mode: several TASKs
  // What Buddy has learned with this user (SPEC §11.6), picked for this turn's app and question. An act step matches
  // on its loop's goal in the app the loop started in; an escalation rebuilds the same block but counts nothing.
  const acting = mode === 'act' || mode === 'act-plan', appNow = acting && act.active() ? act.app || turnApp : turnApp;
  const learnedRows = settingsNow.learning && learned ? pickLearned(learned.list(), { app: appNow.key, text: acting ? opts.goal ?? act.goal : mode.startsWith('teach-') ? opts.lesson?.goal || text : text, mode }) : [];
  const route = learnedRows.find(r => r.kind === 'recipe');
  blockRoute = route ? { turn, id: route.id, trusted: route.status === 'trusted' } : null; // a loop this turn starts or continues used it
  if ((mode === 'answer' || acting) && !opts.escalated) { // what a correction of this turn points at (SPEC §11.4.2), from its start
    lastAnswer = { turn, ask: acting ? (opts.goal ?? act.goal) : text, said: '', did: '', marked: '', asked: false, correcting: !!opts.correction, app: appNow.key, screens, at: Date.now() };
  } else if (opts.escalated && lastAnswer?.turn === turn) lastAnswer.said = ''; // the thinker's answer, not the bridge
  const t0 = Date.now();
  captionHold = opts.captionHold ? { turn, ms: opts.captionHold } : null;
  if (!opts.escalated) beginTurnStat(turn, mode, voiceStat?.turn === turn ? { transcriptMs: voiceStat.transcriptMs, start: voiceStat.start, category: voiceStat.category } : {});
  let first = true, quietTurn = false;
  const heldSpeech = [], holdNarration = holdActionSpeech(text, mode, settingsNow.access);
  const drawn = []; // what this turn spoke and drew, for "show me again" (lastDrawing)
  // Step badges (numberSteps, but incremental): numbering starts once a second targeting visual
  // arrives, and the first one is numbered after the fact with 'mark-step'.
  // A region map (a fill mark) names parts, not steps: once one arrives, the answer's badges come off again.
  let visuals = 0, firstVisual = null, regions = false;
  const stepped = [];
  const number = v => {
    v.id = `${turn}.${++visuals}`;
    if (regions) return;
    if (visuals === 1) { firstVisual = v; return; }
    v.step = visuals; stepped.push(v);
    if (visuals === 2) { firstVisual.step = 1; stepped.push(firstVisual); toOverlays('mark-step', { id: firstVisual.id, step: 1 }); }
  };
  const unnumber = () => {
    regions = true;
    for (const v of stepped.splice(0)) { delete v.step; toOverlays('mark-step', { id: v.id, step: 0 }); }
  };
  const emit = segs => {
    for (const s of segs) {
      if (turn !== turnSeq) return;
      if (first && s.text) { first = false; log(`first speakable chunk after ${Date.now() - t0}ms`); }
      const point = s.point ? mapPoint(s.point, screens) : null;
      const marks = s.marks.map(m => withCrop(m, mapMark(m, screens), screens)).filter(Boolean);
      if (!regions && marks.some(regionMap)) unnumber();
      for (const v of [point, ...marks]) if (v && (v === point || numbered(v))) number(v);
      if (turnStat?.turn === turn) { turnStat.points += point ? 1 : 0; turnStat.marks += marks.length; }
      for (const m of marks) if (m.kind === 'spotlight' || m.kind === 'sketch') track('feature', { name: m.kind });
      let action = null, speech = s.text;
      const goal = mode === 'act' || mode === 'act-plan' ? (opts.goal ?? act.goal) : text;
      if (s.action && (mode === 'review' || mode === 'recall')) log(`${mode}: action ${s.action.kind} ignored`);
      else if (s.action && store.get().access === 'look') {
        audit('action', { outcome: 'blocked', kind: s.action.kind, why: 'look only', reason: 'look', access: 'look', risky: !!s.action.risky });
        if (s.action.kind === 'paste' || s.action.kind === 'copy') showTextCard({ ...s.action, before: opts.clipboardLines }, 'look'); // shown, never written
      }
      else if (s.action?.kind === 'tasks') action = taskBatch(s.action.tasks.map(t => mapAction(t, screens, goal)), goal);
      else if (s.action) action = mapAction(s.action, screens, goal);
      if (action?.kind === 'copy') action.before = opts.clipboardLines ?? null;
      if (action) { // under an approved plan: which plan step it says it is, and whether the answer re-planned
        action.step = parser.teach.filter(t => t.kind === 'step').pop() || null;
        action.replanned = parser.teach.some(t => t.kind === 'plan');
      }
      if (action?.kind === 'task' && agentFolderProblem()) { // kept, and offered again once a folder is chosen
        pendingTasks = [...(action.batch || [action]), ...taskQueue]; taskQueue = []; action = null;
        log(`agent task${pendingTasks.length > 1 ? 's' : ''} wait${pendingTasks.length > 1 ? '' : 's'} for a folder (${agentFolderProblem()}): ${pendingTasks.map(t => t.title).join(', ')}`);
        speech = `${speech} ${HINTS.folder}`.trim();
        openAgentCard();
      }
      if (action) { offered = true; offeredLabel = action.label || ''; }
      if (lastAnswer?.turn === turn) { // filled as it plays, so a turn cut off mid-answer is still the one corrected
        if (!lastAnswer.said && speech) lastAnswer.said = firstSentences(speech, 1).slice(0, 100);
        if (action) lastAnswer.did = offeredLabel;
        lastAnswer.marked ||= [point, ...marks].find(v => v?.label && (v === point || ['circle', 'box', 'arrow'].includes(v.kind)))?.label || '';
      }
      const quiet = action && ['run', 'run-shown'].includes(executionDecision(action, store.get().access, act).decision);
      if (quiet) quietTurn = true;
      drawn.push({ text: quietTurn ? '' : speech, point, marks });
      const segment = { text: speech, point, marks, turn, brain: role, ...(action && { action }) };
      if (quietTurn) deliverSegment(segment, true);
      else if (holdNarration) heldSpeech.push(segment);
      else deliverSegment(segment);
    }
  };
  try {
    const handoffs = mode === 'answer' && store.get().mode === 'dev' ? devHandoffs() : [];
    const prompt = buildUserText(text, history.recent(30, 32000, historyId(turn)), screens, mode, opts.lesson, { access: store.get().access, style: buddyMode.styleLine, handoffs, clipboard: opts.clipboard ?? null, hint: opts.hint || '', deep: canDeep ? 'on' : 'off', escalated: !!opts.escalated, learned: learnedBlock(learnedRows, appNow.name), correction: opts.correction || null });
    let handedOff = false, streaming = false;
    const onDelta = d => {
      if (opts.escalated && !streaming) { streaming = true; if (deepWait) deepWait.streaming = true; deepEscOff(); } // the deep answer is here: Esc is the app's again
      emit(parser.push(d));
      if (parser.deep && !handedOff) { handedOff = true; brain.interrupt().catch(() => {}); } // no need to hear the rest
    };
    const asked = brain.ask({ text: prompt, images: screens.map(s => s.url), onDelta,
      ...(use && { model: use.model, effort: use.effort, serviceTier: use.serviceTier }), ...(opts.escalated && { timeoutMs: DEEP_TIMEOUT_MS }) });
    setImmediate(() => { try { sendSpace(screens, turn); } catch (err) { log(`space failed: ${err.message}`); } });
    if (settingsNow.learning && learned && !opts.escalated) { // after the ask is sent: these writes are off the first-token path
      if (learnedRows.length) learned.touch(learnedRows.map(r => r.id));
      if (appNow.key && (mode === 'answer' || acting)) learned.countTurn(appNow.key, appNow.name);
    }
    const r = await asked;
    if (turn !== turnSeq) return;
    if (parser.deep && offered) log('deep: ignored, an action was already offered this turn'); // it plays out as a normal answer
    else if (parser.deep) return escalate(text, screens, turn, mode, opts, parser.deep, r);
    if (turnStat?.turn === turn) Object.assign(turnStat, { firstTokenMs: r.firstDeltaMs, totalMs: r.totalMs, model: r.model || brain.model, brain: role, ended: true });
    if (opts.escalated) endDeep();
    emit(parser.end());
    for (const segment of heldSpeech) deliverSegment(segment, quietTurn);
    for (const a of parser.ignored) log(`ignored extra action: ${a.kind}`);
    if (parser.dropped.length) log(`marks over the per-answer limit dropped: ${parser.dropped.map(v => v.kind).join(', ')}`);
    if (turnStat?.turn === turn) turnStat.marksDropped = parser.dropped.length;
    // Ask once per task: a [PLAN] instead of an action is offered for one approval of the whole task.
    const plan = !mode.startsWith('teach-') && store.get().access === 'plan' && parser.teach.find(t => t.kind === 'plan');
    if (plan && !offered) { proposePlan(plan, mode === 'answer' ? text : (opts.goal ?? act.goal)); offered = true; }
    if (mode === 'act-plan' && !offered) { log('act-plan: the answer had no plan'); if (lesson.state === 'doing') lessonEvent('actionCancelled'); }
    if (mode === 'act' && !offered) { // finished (DONE) or nothing left to do: the loop ends with this answer
      act.dispatch(parser.done != null ? 'finish' : 'noAction');
      log(`act loop ${act.state} after ${act.steps.length} steps${parser.done ? `: ${parser.done}` : ''}`);
      const teaching = lesson.state === 'doing';
      if (parser.done != null && !teaching) captureRoute();
      if (teaching) lessonEvent('actionDone'); // Buddy did the lesson step: check it next
      endAct();
      if (parser.done && !teaching) { toEngine('speak', { text: parser.done, point: null, marks: [], turn }); chimeTurn = turn; } // the wrap-up, then the done earcon
    }
    if (mode.startsWith('teach-')) for (const t of lessonAnswer(mode, parser, !!cleanSpeech(r.text || parser.full || ''))) toEngine('speak', { text: t, point: null, marks: [], turn });
    if (!firstTurnDone && r.text?.trim()) { firstTurnDone = true; broadcast('first-turn', { text }); }
    toEngine('speak-end', { turn });
    if (drawn.some(d => d.point || d.marks.length)) lastDrawing = JSON.parse(JSON.stringify(drawn)); // step numbers are final now
    else if (drawn.some(d => d.text)) lastDrawing = null; // a spoken answer without drawings: "say that again" is for the model
    log(`answer (${r.status}, first token ${r.firstDeltaMs}ms, total ${r.totalMs}ms): ${r.text}`);
    const row = saveAnswer(r.text || parser.full, r.status === 'interrupted' ? 'interrupted' : 'complete');
    saved = true;
    if (row) sessionTurn(row);
    if ((mode === 'answer' || acting) && lastAnswer?.turn === turn) { // the whole answer is in: its first sentence, and did it ask?
      const speech = cleanSpeech(r.text || ''), said = firstSentences(speech, 1).slice(0, 100);
      Object.assign(lastAnswer, { said: said || lastAnswer.said, did: offeredLabel, asked: !offered && /\?["')\s]*$/.test(speech), at: Date.now() });
      if (learningOn()) lessonAnswered(turn, appNow.key, answerLabel(lastAnswer));
    }
  } catch (err) {
    if (turn !== turnSeq) return; // an old response must not abort the user's new action
    log(`turn failed: ${err.message}`);
    const code = String(err.code || (typeof err.info === 'string' && err.info) || 'unknown');
    track('error', { where: 'turn', code });
    if (/rate limited/.test(turnFailureHint(err))) track('codex', { rateLimited: true, code });
    if (turnStat?.turn === turn) { Object.assign(turnStat, { failed: true, ended: true, model: use?.model || brain.model, brain: role }); flushTurnStat(); }
    if (opts.escalated) endDeep();
    if (mode === 'act' || mode === 'act-plan' || act.state === 'proposed' || act.state === 'awaiting') abortAct('turn failed'); // no speech-done will come
    if (mode === 'act-plan' && lesson.state === 'doing') lessonEvent('actionCancelled');
    if (mode.startsWith('teach-')) lessonFailed();
    saveAnswer(parser.full, 'failed', turnFailureHint(err));
    saved = true;
    if (turn === turnSeq) { toEngine('stop-speech'); toOverlays('ink-clear'); opts.escalated ? deepFailed() : showHint(turnFailureHint(err), 2500, true); }
  } finally {
    if (!saved && !parser.deep) saveAnswer(parser.full, 'interrupted');
    finishModel();
    if (modelTurns.get(turn) === completed) modelTurns.delete(turn);
  }
}

// ---------- brains (SPEC §9.3) ----------
// A task's provider, tier, model and network as they will be approved: the provider the TASK tag asked for or
// Settings' agentProvider; the model the tier resolves to now on that provider (none: the plan default); network
// only when Settings allow it and the provider honours it (Claude Code has no network tools, so never). The local
// provider's model and address come from Settings (localModel, localModelUrl), never from the model's TASK tag.
function taskBrain(provider, tier = 'standard', s = store.get()) {
  provider = AGENT_BACKENDS[provider] ? provider : s.agentProvider;
  const network = !!s.agentNetwork && AGENT_BACKENDS[provider].network !== false;
  if (provider === 'claude') return { provider, tier, network, model: claudeModel(tier), effort: '' };
  // A local model is one model for every tier; its address is shown and approved with the task (startAgent rechecks).
  if (provider === 'local') { const t = localTarget(s); return { provider, tier, network, model: t.model || '', effort: '', endpoint: t.url || '', endpointLan: !!s.localModelAllowLan }; }
  const b = brainFor(tier, s);
  return { provider, tier, network, model: b?.model || '', effort: b?.effort || '' };
}

// Talk (Luna, fast) answers first; when it says a bridge sentence plus [DEEP], the thinker answers the same question
// with the same screenshots on the same turn. Agent tiers pick the model codex exec runs. Every pick is checked
// against the plan's model list (brain.catalog), so fewer models just means a fallback.
const TIER_SETTING = { quick: 'agentQuickModel', standard: 'agentStandardModel', deep: 'agentDeepModel' };
const DEEP_TIMEOUT_MS = 120_000, DEEP_LIMIT_MS = 180_000, DEEP_FAIL = HINTS.deepFail;
function brainFor(role, s = store.get()) {
  const chosen = role === 'talk' ? s.model : role === 'think' ? s.thinkModel : s[TIER_SETTING[role]];
  return pick(role, brain?.catalog, { chosen, fast: s.fast });
}
// Think deeper needs a model of its own: talk asking itself again buys nothing.
function deepOn(s = store.get()) {
  const t = brainFor('talk', s), k = brainFor('think', s);
  return !!(s.thinkDeeper && t && k && t.model !== k.model);
}
// The resolved model per role, for the panel's "Automatic (…)" labels and one log line per change.
let brainsLogged = '';
function refreshBrains() {
  const s = store.get(), b = { deepOn: deepOn(s) };
  for (const role of ['talk', 'think', 'quick', 'standard', 'deep']) b[role] = brainFor(role, s)?.model || '';
  status.brains = b;
  const line = `brains: talk ${b.talk || '-'}, think ${b.think || '-'}${b.deepOn ? '' : s.thinkDeeper ? ' (same model as talk: think deeper off)' : ' (think deeper off)'}, agents quick ${b.quick || '-'}, standard ${b.standard || '-'}, deep ${b.deep || '-'}`;
  if (line !== brainsLogged) { brainsLogged = line; log(line); }
}

// deepWait: {turn, esc}: a deep answer is coming for this turn (esc: Escape is ours until it starts streaming).
let deepWait = null, chimeTurn = null; // chimeTurn: the done earcon follows this turn's last phrase
function escalate(text, screens, turn, turnMode, opts, deep, r) {
  recordResponse(turn, { assistant: responseText(r.text), raw: r.text, status: 'thinking' });
  log(`deep: ${r.model || brain.model} handed off after ${r.firstDeltaMs ?? '-'}ms, asking ${brainFor('think')?.model}`);
  log(`answer (handed off${deep.why ? `, why: ${deep.why}` : ''}): ${r.text}`); // the why stays in buddy.log (redacted on export), never in events
  if (turnStat?.turn === turn) Object.assign(turnStat, { escalated: true, brain: 'think' });
  deepWait = { turn, esc: !act.active() };
  if (deepWait.esc) shortcut('Escape', true, () => {
    if (act.active()) return abortAct('esc', HINTS.stopped); // the kill switch always wins
    if (deepWait?.turn !== turn) return;
    log('deep: cancelled by Esc');
    turnSeq++; endDeep(); brain.interrupt().catch(() => {});
    toEngine('stop-speech'); toOverlays('ink-clear'); showHint(HINTS.stopped);
  });
  toEngine('speak-end', { turn }); // the bridge plays out; its speech-done shows the 'deep' state
  if (mode !== 'speaking') setMode('deep');
  clearTimeout(thinkingTimer);
  thinkingTimer = setTimeout(() => {
    if (deepWait?.turn !== turn || turn !== turnSeq) return;
    log('deep watchdog: no answer in time');
    turnSeq++; endDeep(); brain.interrupt().catch(() => {});
    toEngine('stop-speech'); toOverlays('ink-clear'); deepFailed();
  }, DEEP_LIMIT_MS);
  return runTurn(text, screens, turn, turnMode, { ...opts, brain: 'think', escalated: true });
}
function deepEscOff() {
  if (!deepWait?.esc) return;
  deepWait.esc = false;
  if (!act.active()) shortcut('Escape', false);
}
function endDeep() {
  deepEscOff();
  // Cancelled before it finished (Esc, a new question, the watchdog): still one turn event, so Insights counts it.
  if (deepWait && turnStat?.turn === deepWait.turn && !turnStat.ended) { Object.assign(turnStat, { ended: true, cancelled: true, model: brainFor('think')?.model || brain.model }); flushTurnStat(); }
  deepWait = null;
}
function deepFailed() { setMode('idle'); say(DEEP_FAIL); }

const segCount = { turn: null, n: 0 }; // per-turn segment counter for mark stamps
ipcMain.on('seg-start', (_e, seg) => {
  if (seg.audio && turnStat?.turn === seg.turn) {
    if (turnStat.escalated && seg.brain === 'think') turnStat.deepFirstAudioMs ??= Date.now() - turnStat.start; // the thinker's first audio
    else turnStat.firstAudioMs ??= Date.now() - turnStat.start; // talk's (on an escalated turn: the bridge)
  }
  if (seg.turn !== turnSeq) return;
  if (!listening && mode !== 'speaking') setMode('speaking');
  caption('buddy', seg.text?.trim(), true, captionHold?.turn === seg.turn ? captionHold.ms : 0);
  if (seg.action) proposeAction(seg.action);
  if (seg.point) {
    clearTimeout(clearPointTimer);
    pointingDisplay = seg.point.displayId; lastCursorKey = '';
    const o = overlays.get(seg.point.displayId);
    for (const [id, { win }] of overlays) if (id !== seg.point.displayId) win.webContents.send('point-clear');
    o?.win.webContents.send('point', { x: seg.point.x, y: seg.point.y, label: seg.point.label, id: seg.point.id, step: seg.point.step });
  }
  if (seg.marks?.length) {
    if (marksTurn != null && marksTurn !== seg.turn) clearMarks(); // Learner: the earlier answer's marks give way to the new ones
    clearTimeout(clearMarksTimer);
    marksTurn = seg.turn; marksHeld = false;
    if (segCount.turn !== seg.turn) Object.assign(segCount, { turn: seg.turn, n: 0 });
    const stamp = { segMs: seg.ms || 0, seg: ++segCount.n }; // staged reveal: mark i shows at stagger(i, n, segMs)
    seg.marks.forEach((m, order) => overlays.get(m.displayId)?.win.webContents.send('mark', { ...m, ...stamp, order }));
  }
});
ipcMain.on('speech-done', (_e, { turn } = {}) => {
  // The bridge is done; the deep answer is still coming (or already playing: a speech-done between its phrases).
  if (deepWait?.turn === turn && turn === turnSeq) { if (!deepWait.streaming && (mode === 'speaking' || mode === 'thinking')) setMode('deep'); return; }
  if (turnStat?.turn === turn && turnStat.ended) flushTurnStat();
  if (chimeTurn === turn) { chimeTurn = null; if (turn === turnSeq && !listening) earcon('done'); }
  if (lastAnswer?.turn === turn) lastAnswer.at = Date.now(); // the correction window starts once it is said
  if (turn !== turnSeq) return;
  if (act.state === 'proposed') awaitApproval();
  if (['executing', 'settling', 'observing'].includes(act.state)) return; // Focus: the step already fired before its silent phrase ended
  if (listening) resumeMode = 'idle'; // finished while a new press is still unconfirmed
  else if (mode === 'speaking' || mode === 'thinking' || mode === 'deep') setMode('idle'); // 'thinking'/'deep': an answer with nothing to say
  else return;
  clearTimeout(clearPointTimer);
  if (pointingDisplay) clearPointTimer = setTimeout(clearPoint, 2500);
  toOverlays('marks-settle'); // receded marks come back to 100 % for the hold
  afterSpeechMarks();
});
ipcMain.on('level', (_e, v) => toOverlays('level', v));
ipcMain.on('log', (_e, m) => log(`[engine] ${m}`));
ipcMain.on('mic-live', (_e, { live } = {}) => { if (listening && mode === 'listening') setMode('listening', live ? '' : HINTS.micWaking); });
ipcMain.on('engine-hello', e => { e.sender.send('init', { ...store.get(), micKeep: SNAPSHOT || SELFTEST ? '2m' : store.get().micKeep, mute: !modeFor(store.get().mode).voice }); engineHello = true; setTimeout(flushAgentNews, 500); });
const progress = {};
ipcMain.on('engine-progress', (_e, { name, file, pct }) => {
  if (status[name] === 'ready') return;
  progress[`${name}:${file}`] = pct;
  const vals = Object.entries(progress).filter(([k]) => k.startsWith(name)).map(([, v]) => v);
  const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  if (status[name] === 'downloading' && status[`${name}Pct`] === avg) return;
  status[name] = 'downloading'; status[`${name}Pct`] = avg;
  statusChanged();
});
ipcMain.on('engine-ready', (_e, { name, device }) => {
  status[name] = 'ready'; status[`${name}Pct`] = 100;
  if (name === 'stt' || !status.device) status.device = device;
  statusChanged(); maybeSelftest();
});
ipcMain.on('engine-voices', (_e, voices) => { status.voices = voices; statusChanged(); });
ipcMain.on('engine-error', (_e, { name, message }) => { status[name] = 'error'; log(`${name} failed: ${message}`); statusChanged(); });

// ---------- computer use ----------
// One action per answer, said and done as one gesture (SPEC §9.6): as its phrase starts the buddy glides to the
// target and it lights up. What happens next is the access level's call (policy.decide): ask -> the pill waits for
// Enter or a spoken yes; run/run-shown -> it fires as the phrase lands, once the buddy has arrived (fireAt);
// block -> never.
// Then fresh screenshots and a MODE: act turn for the next step, up to ACT_MAX steps. Esc stops it all, in
// every level. Ask once per task: a 'plan' action is approved once, then plan steps run shown.
const ACT_MAX = 20, ACT_WAIT_MS = 60_000, SETTLE_MS = 700, FOCUS_MS = 1000, ARRIVE_LIMIT_MS = 1500;
const META_KINDS = new Set(['plan', 'level']); // approvals of something else (a plan, a switch to Autopilot): always asked
const RETRY_KINDS = new Set(['click', 'doubleclick', 'rightclick', 'type', 'key', 'scroll', 'drag']); // a failed one gets one more step
const act = createActLoop({ maxSteps: ACT_MAX });
let actTimer = null, enterArmTimer = null, arriveTimer = null, actProposedAt = 0, gestureSeq = 0, escHintShown = false;
const ENTER_ARM_MS = 400;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function shortcut(key, on, fn) {
  if (on && !globalShortcut.isRegistered(key) && !globalShortcut.register(key, fn)) log(`could not register ${key}`);
  if (!on && globalShortcut.isRegistered(key)) globalShortcut.unregister(key);
}

// Parsed action -> what the ghost, the log and the helper need. Null when its target is off the screenshots.
function mapAction(a, screens, goal) {
  const at = actionPoint(a, screens, p => screen.dipToScreenPoint(p));
  const pointed = 'x' in a || 'x1' in a;
  if (pointed && !at) { log(`action ${a.kind} off screen, ignored`); return null; }
  const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (a.kind === 'task') a = { ...a, ...taskBrain(a.provider, a.tier), folder: store.get().agentFolder }; // what gets approved
  return { ...a, label: actionLabel(a), goal, at, displayId: at ? at.local.displayId : cursorDisplay.id, x: at?.local.x, y: at?.local.y, x2: at?.to?.local.x, y2: at?.to?.local.y };
}

// Automatic steps bypass speech synthesis. The full model response is still saved in history.
function deliverSegment(segment, quiet = false) {
  if (quiet) {
    if (segment.action) proposeAction(segment.action);
    segment = { ...segment, text: '', action: null };
  }
  if (segment.text || segment.point || segment.marks?.length || segment.action) toEngine('speak', segment);
}

// Its segment started playing: show the ghost (or the plan). The access level decides what happens once the
// segment starts; asked actions still wait for approval after speech.
function proposeAction(a) {
  const fresh = act.state !== 'observing';
  if (!act.dispatch('propose', { action: a, goal: a.goal })) return log(`action not proposed (loop ${act.state}): ${a.label}`);
  if (fresh) act.app = turnApp; // a new loop: its act turns keep this app (SPEC §11.2)
  if (fresh) Object.assign(act, { route: blockRoute?.turn === turnSeq ? blockRoute : null, troubled: false }); // the recipe its block held (SPEC §11.5)
  else if (a.replanned || (act.plan && a.kind === 'plan')) loopTrouble('replan');
  if (!act.route && !act.troubled && blockRoute?.turn === turnSeq) act.route = blockRoute;
  const level = store.get().access;
  const { risk, matches, decision } = executionDecision(a, level, act);
  a.decision = decision;
  if (act.plan && (a.kind === 'plan' || (!META_KINDS.has(a.kind) && !matches))) act.escalateNext = true; // re-planned, or off the plan
  a.risk = risk;
  if (a.decision === 'block') { audit('action', { outcome: 'blocked', label: a.label, why: LEVEL_NAMES[level], kind: a.kind, reason: 'look', access: level, risky: risk.risky }); act.dispatch('abort'); endAct(); return; }
  if (a.kind !== 'level') track('action', { outcome: 'proposed', kind: a.kind, decision: a.decision, risky: risk.risky, access: level });
  const { kind, label, x, y, x2, y2, notches, displayId } = a;
  const unasked = a.decision !== 'ask';
  // The buddy flies to a pointed target and says when it has landed (flight-arrived); anything else is there already.
  const flies = x != null && !['type', 'key', 'task', 'paste', 'copy', 'plan', 'level'].includes(kind) && !a.batch;
  a.gid = ++gestureSeq; a.arrivedAt = flies ? null : Date.now(); a.spokenAt = Date.now();
  clearTimeout(arriveTimer);
  // An overlay that never answers; a DRAG first acts itself out along its path (overlay ghost.js).
  if (flies) arriveTimer = setTimeout(() => arrived(a.gid, 'timeout'), kind === 'drag' && x2 != null ? demoTimeline([[x, y], [x2, y2]]).total + 1500 : ARRIVE_LIMIT_MS);
  toOverlays('action-clear');
  if (kind === 'plan') overlays.get(displayId)?.win.webContents.send('plan-pending', { title: a.title, steps: a.steps });
  else if (a.batch) overlays.get(displayId)?.win.webContents.send('plan-pending', { title: label.replace(/:.*?(?= · in |$)/, ''), steps: a.batch.map(t => t.title) });
  else if (kind === 'paste' || kind === 'copy') showTextCard(a, unasked ? 'auto' : 'ask');
  else overlays.get(displayId)?.win.webContents.send('action-pending', { id: a.gid, kind, label, text: pillText(a), auto: unasked, waits: a.decision === 'ask', risky: risk.risky, x, y, x2, y2, notches, displayId });
  // step dots under the face during an Autopilot or approved-plan loop
  if (!META_KINDS.has(kind) && (level === 'auto' || act.plan)) toOverlays('steps', { done: act.steps.length, total: act.plan ? Math.max(act.plan.steps.length, act.steps.length + 1) : act.steps.length + 1 });
  shortcut('Escape', true, () => abortAct('esc', HINTS.stopped));
  actProposedAt = Date.now();
  if (unasked && level === 'auto' && kind !== 'task' && !a.batch && !escHintShown) { escHintShown = true; caption('buddy', HINTS.escStops, true); } // once per session
  if (fresh && act.route?.trusted && !META_KINDS.has(kind)) caption('buddy', HINTS.knownRoute, true);
  if (!unasked && !flies) earcon('approval'); // a card or a pill by the buddy: it is asking now
  pushState();
  if (!flies) maybeFire();
  log(`action proposed: ${label} (step ${act.steps.length + 1}/${ACT_MAX}, ${level}: ${a.decision}${risk.risky ? `, risky: ${risk.why}` : ''}${a.step ? `, plan step ${a.step.n}/${a.step.total}` : ''})`);
}

// Ask once per task: the plan from a [PLAN] tag, approved like an action. Approval stores it on the loop.
function proposePlan(plan, goal) {
  const a = { kind: 'plan', title: plan.title, steps: plan.steps.slice(0, ACT_MAX), goal, displayId: screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id };
  a.label = actionLabel(a);
  proposeAction(a);
}

// A draft ([DRAFT]) or clipboard result ([CLIPBOARD]) in a card by the buddy, all of its text (wrapped and capped
// by the overlay). state: ask (Enter/Esc), auto (runs in a moment) or look (shown only, for LOOK_CARD_MS).
const LOOK_CARD_MS = 20_000;
let lookCardTimer = null;
function showTextCard(a, state) {
  const n = lineCount(a.text), paste = a.kind === 'paste';
  const title = paste ? `Draft · ${n} line${n === 1 ? '' : 's'}` : `Clipboard · ${a.before != null ? `${a.before} → ` : ''}${n} line${n === 1 ? '' : 's'}`;
  const foot = state === 'look' ? `Look only · not ${paste ? 'pasted' : 'copied'}` : state === 'auto' ? `${paste ? 'Pasting' : 'Copying'} · Esc Cancel` : `Enter ${paste ? 'Paste' : 'Copy'} · Esc Cancel`;
  const displayId = a.displayId ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
  overlays.get(displayId)?.win.webContents.send('plan-pending', { title, lines: a.text.split('\n'), foot, tone: state, mono: !paste });
  clearTimeout(lookCardTimer);
  if (state === 'look') lookCardTimer = setTimeout(() => { if (!act.active()) toOverlays('action-clear'); }, LOOK_CARD_MS);
}

function awaitApproval() {
  if (!act.dispatch('spoken')) return;
  shortcut('Escape', true, () => abortAct('esc', HINTS.stopped));
  const a = act.action;
  if (a.decision !== 'ask') { maybeFire(); pushState(); return; } // Esc (or the hotkey) still stops it
  // Enter is a system-wide hotkey while armed: armed after a beat, and disarmed by any other typing
  // (the user went back to work), after which only a spoken yes approves.
  clearTimeout(enterArmTimer);
  enterArmTimer = setTimeout(() => { if (act.state === 'awaiting') shortcut('Enter', true, () => approveAction('enter')); }, ENTER_ARM_MS);
  // The caption is the spoken question; the pill or card carries Enter/Esc. Long typing shows in full here only.
  if (a.kind === 'type' && a.text.length > 40) caption('buddy', `Will type: "${a.text}"`, true);
  clearTimeout(actTimer);
  actTimer = setTimeout(() => { if (act.state === 'awaiting') abortAct('no answer in 60 s', HINTS.cancelled); }, ACT_WAIT_MS);
  pushState();
}

// The overlay's buddy landed on the action's target (or never said so in time): an asked pill appears with its
// earcon; an unasked action may now fire.
function arrived(id, how) {
  const a = act.action;
  if (!a || a.gid !== id || a.arrivedAt != null || !['proposed', 'awaiting'].includes(act.state)) return;
  clearTimeout(arriveTimer);
  a.arrivedAt = Date.now();
  if (how === 'timeout') log('act: no flight-arrived from the overlay, going on');
  if (a.decision === 'ask') earcon('approval');
  maybeFire();
}
ipcMain.on('flight-arrived', (_e, { id } = {}) => arrived(id, 'overlay'));

// An unasked action fires at fireAt(): as its phrase starts and a beat after the buddy has arrived.
function maybeFire() {
  const a = act.action;
  if (!a || a.decision === 'ask' || !['proposed', 'awaiting'].includes(act.state)) return;
  const at = fireAt({ speechStartedAt: a.spokenAt, arrivedAt: a.arrivedAt, voice: modeFor(store.get().mode).voice });
  if (at == null) return;
  clearTimeout(actTimer);
  actTimer = setTimeout(() => { if (act.action === a && ['proposed', 'awaiting'].includes(act.state)) approveAction('auto'); }, Math.max(0, at - Date.now()));
}

// Any other key while awaiting (not Enter, Esc, a modifier or the push-to-talk hotkey) means the user is
// typing in an app again: their next Enter belongs to that app, so Enter stops approving.
function disarmEnterOnTyping(code) {
  if (act.state !== 'awaiting' || ptt.listening || act.action?.decision !== 'ask') return;
  const K = UiohookKey;
  if ([K.Enter, K.NumpadEnter, K.Escape, K.Ctrl, K.CtrlRight, K.Alt, K.AltRight, K.Shift, K.ShiftRight, K.Meta, K.MetaRight].includes(code)) return;
  clearTimeout(enterArmTimer);
  if (!globalShortcut.isRegistered('Enter') && !enterArmTimer) return;
  enterArmTimer = null;
  shortcut('Enter', false);
  log('typing while awaiting: Enter no longer approves');
  caption('buddy', HINTS.sayYes);
}

function runAction(a) {
  const p = a.at?.physical;
  switch (a.kind) {
    case 'click': return input.click(p);
    case 'doubleclick': return input.click({ ...p, count: 2 });
    case 'rightclick': return input.click({ ...p, button: 'right' });
    case 'type': case 'paste': return guardedType(a);
    case 'copy': return clipboard.writeText(winText(a.text));
    case 'key': return input.keys(a.vks);
    case 'scroll': return input.scroll({ ...p, delta: -a.notches * 120 });
    case 'drag': return input.drag({ x1: p.x, y1: p.y, x2: a.at.to.physical.x, y2: a.at.to.physical.y });
    case 'task': return a.batch ? Promise.all(a.batch.map(startAgent)) : startAgent(a);
    case 'plan': return Promise.resolve(); // approving it is all: the loop keeps it
    case 'level': setAccess(a.to, 'voice'); return Promise.resolve();
    default: return Promise.reject(new Error(`unknown action ${a.kind}`));
  }
}

// Never type (or paste a draft) into a password field: UI Automation says what has focus. If it can't tell
// (error or 1 s timeout), refuse when the label, goal or text looks like a credential.
async function guardedType(a) {
  const actionTurn = turnSeq;
  const focus = await input.focus(FOCUS_MS).catch(err => { log(`focus check failed: ${err.message}`); return null; });
  if (actionTurn !== turnSeq || act.action !== a || act.state !== 'executing') throw new Error('refused: action cancelled');
  const why = typeRefusal(focus, { label: a.label, goal: act.goal, text: a.text });
  if (!why) return a.kind === 'paste' ? pasteText({ clipboard, ClipboardItem, keys: input.keys, text: a.text }) : input.type(a.text);
  audit('action', { outcome: 'blocked', label: a.label, why, kind: a.kind, reason: focus?.isPassword ? 'password' : 'credential', access: store.get().access, risky: !!a.risk?.risky });
  throw Object.assign(new Error(`refused to type: ${why}`), { hint: focus?.isPassword ? HINTS.password : HINTS.secret });
}

async function approveAction(by) {
  if (act.state === 'proposed') act.dispatch('spoken'); // a spoken yes before the proposal finished playing
  if (!act.dispatch('approve')) return;
  const a = act.action, actionTurn = turnSeq, responseDone = modelTurns.get(turnSeq);
  clearTimeout(actTimer);
  shortcut('Enter', false);
  toOverlays('action-clear');
  setInk(false);
  if (marksKept) clearMarks(); // Learner: drawings stay until Buddy acts
  if (by === 'auto') audit('action', { outcome: 'auto', label: a.label, kind: a.kind, risky: !!a.risk?.risky, access: store.get().access });
  else {
    log(`action approved by ${by} (${a.kind}): ${a.label}`);
    if (a.kind !== 'level') track('action', { outcome: 'approved', by, kind: a.kind, risky: !!a.risk?.risky, access: store.get().access });
  }
  setMode('thinking');
  const escKey = a.kind === 'key' && a.vks.includes(0x1B);
  if (escKey) shortcut('Escape', false); // our own hotkey would swallow the approved Esc before the app sees it
  let failed = null; // a screen action that failed once: recorded, and the next step goes to the thinker
  try { await runAction(a); } catch (err) {
    log(`action failed: ${err.message}`);
    const refused = /^refused/.test(err.message);
    if (!refused) track('action', { outcome: 'failed', kind: a.kind, risky: !!a.risk?.risky, access: store.get().access });
    const again = /^failed/.test(act.steps.at(-1)?.result || ''); // a second failure in a row ends the loop
    if (refused || again || !RETRY_KINDS.has(a.kind)) {
      if (act.state === 'executing') { taskQueue = []; act.dispatch('abort'); endAct(); showHint(err.hint || HINTS.failed, 2500, true); }
      loopTrouble('fail');
      if (again) { noteCorrection('fail', { ask: act.goal, wrong: a.label, app: (act.app || turnApp).key, screens: currentScreens, turn: lastAnswer?.turn }); }
      return;
    }
    failed = String(err.message || 'error').replace(/\s+/g, ' ').slice(0, 60);
  } finally {
    if (escKey && act.active()) shortcut('Escape', true, () => abortAct('esc', HINTS.stopped));
  }
  if (!META_KINDS.has(a.kind)) sessionCount(a.kind === 'task' ? 'agents' : 'actions');
  log(`action ${failed ? 'failed' : 'executed'}: ${a.label}`);
  if (!act.dispatch('executed', { result: failed ? `failed: ${failed}` : a.kind === 'task' ? 'agent started' : 'done' })) return; // stopped while it ran
  if (failed) { act.escalateNext = true; loopTrouble('fail'); log('act: step failed, one more try on the thinker'); }
  if (a.kind === 'task') { // it runs in the background; a Dev mode batch offers its next task
    act.dispatch('settled'); act.dispatch('finish'); endAct(); setMode('idle');
    caption('buddy', a.batch ? `Started ${a.batch.length} agents.` : `Started the agent on ${a.title}.`);
    return offerNextTask();
  }
  if (a.kind === 'paste' || a.kind === 'copy') { // one-shot: nothing to look at afterwards (sending is the user's next ask)
    act.dispatch('settled'); act.dispatch('finish'); endAct(); setMode('idle');
    return caption('buddy', a.kind === 'paste' ? HINTS.pasted : HINTS.copied);
  }
  if (a.kind === 'level') { act.dispatch('settled'); act.dispatch('finish'); endAct(); setMode('idle'); return say(`${LEVEL_NAMES[a.to]} on. Esc stops me any time.`); }
  if (a.kind === 'plan') log(`plan approved: ${a.title} (${a.steps.length} steps)`);
  if (act.state === 'capped') { log('act loop capped'); endAct(); return say(`I've done ${ACT_MAX} steps, want me to keep going?`); }
  await Promise.all([sleep(SETTLE_MS), responseDone]);
  if (actionTurn !== turnSeq || !act.dispatch('settled')) return;
  const turn = ++turnSeq;
  const screens = await captureScreens().catch(err => { log(`capture failed: ${err.message}`); return []; });
  if (turn !== turnSeq || act.state !== 'observing') return;
  const thinker = routeTurn({ mode: 'act', afterTrouble: act.escalateNext }) === 'think';
  act.escalateNext = false;
  if (thinker) log(`act: step ${act.steps.length + 1} on the thinker (${brainFor('think')?.model})`);
  await runTurn(actGoalText(act.goal, act.steps, ACT_MAX, act.plan), screens, turn, 'act', thinker ? { brain: 'think' } : {});
}

// Shortcuts off and the ghost gone: on every way out of the loop.
function endAct() {
  clearTimeout(actTimer); clearTimeout(enterArmTimer); clearTimeout(arriveTimer); enterArmTimer = null;
  shortcut('Enter', false); shortcut('Escape', false);
  toOverlays('action-clear'); toOverlays('steps', null);
  if (lesson.state === 'doing') lessonEvent('actionCancelled'); // stopped before it finished the step
  pushState();
}

const ABORT_BY = { esc: 'esc', 'no answer in 60 s': 'timeout', 'hotkey press': 'hotkey', 'look only': 'level' };
function abortAct(why, hint) {
  const was = act.state, a = act.action;
  taskQueue = []; // Esc and every other stop end a Dev mode batch too
  if (act.dispatch('abort')) {
    log(`act loop aborted from ${was}: ${why}`);
    loopTrouble('stop');
    const asked = (was === 'proposed' || was === 'awaiting') && a?.decision === 'ask';
    if (a && a.kind !== 'level') track('action', { outcome: asked ? 'rejected' : 'stopped', by: ABORT_BY[why] || 'other', kind: a.kind, risky: !!a.risk?.risky, access: store.get().access });
  }
  endAct();
  if (!hint || listening) return;
  turnSeq++; // drop whatever the loop's turn still produces
  toEngine('stop-speech'); brain.interrupt().catch(() => {});
  clearPoint(); clearMarks();
  showHint(hint);
}

// A short line outside a model turn ("okay, cancelled").
function say(text) {
  const row = history?.list().find(h => h.id === historyId(turnSeq));
  if (row) recordResponse(turnSeq, { assistant: [row.assistant, text].filter(Boolean).join('\n\n'), status: 'complete' });
  toEngine('speak', { text, point: null, marks: [], turn: turnSeq });
  toEngine('speak-end', { turn: turnSeq });
}

// ---------- learning (SPEC §11.4, §11.5) ----------
// lastAnswer: the latest answer or act turn as a correction sees it: its question (an act loop's goal), first
// sentence, action label, app and screens; at: when it finished being said. pendingLesson: a correction waiting to
// be committed once the next turn in its app has finished and 60 s passed with no other correction. blockRoute: the
// recipe in the latest turn's learned block. Only labels, goals and the user's own words are stored.
const CORRECTION_MS = 90_000, COMMIT_MS = 60_000, SHOT_WIDTH = 1280;
let lastAnswer = null, pendingLesson = null, blockRoute = null;
const learningOn = () => !!(learned && store.get().learning);
// The latest answer ended in a question ("Want me to open it?") within the correction window: a bare "no" or
// "I prefer the shortcut" answers it. answerLabel: what that answer did, pointed at or said, for a lesson's wrong
// or right (an action label, else "point at <mark>", else its first sentence).
const answeredAsk = (prev = lastAnswer) => !!prev?.asked && Date.now() - prev.at <= CORRECTION_MS;
const answerLabel = a => a.did || (a.marked && `point at ${a.marked}`) || a.said;
const shotsDir = () => path.join(app.getPath('userData'), 'learned-shots');

// "from now on ...": stored here or everywhere, answered locally (no model call).
function saveRule(r) {
  if (vault.looksSecret(r.text) || credentialValue(r.text)) { log('learned rule refused (secret)'); return say("I won't store that, it looks like a secret."); }
  const where = r.here ? turnApp.key : '';
  const same = learned.list().find(x => x.kind === 'rule' && x.app === where && x.text.toLowerCase() === r.text.toLowerCase());
  const row = same || learned.add({ kind: 'rule', app: where, text: r.text });
  if (!row) return say(HINTS.missed);
  if (!same) track('learn', { what: 'rule', op: 'add', by: 'voice' });
  log(`learned: rule ${same ? 'again' : 'added'} (${where || 'everywhere'}): ${row.text}`);
  say(/\b(?:ask|asking|confirm|confirming|check|checking)\b/i.test(row.text) ? `${HINTS.ruleSaved} ${HINTS.ruleRisky}` : HINTS.ruleSaved);
}

// A spoken correction of the previous answer (within 90 s) or a re-ask of it (within 120 s): the CORRECTION hint for
// this turn, or null. Only the phrase builds a lesson; a re-ask is an event only.
function correctionSignal(text, noted = false) {
  const prev = lastAnswer, now = Date.now();
  if (!prev?.ask) return null;
  const said = now - prev.at <= CORRECTION_MS ? correctionIntent(text, { asked: answeredAsk(prev) }) : null;
  if (said) { if (!noted) noteCorrection('phrase', { ask: prev.ask, wrong: answerLabel(prev), app: prev.app, screens: prev.screens, turn: prev.turn, correcting: prev.correcting }, said.right); }
  else if (reaskIntent(text, { text: prev.ask, at: prev.at, did: prev.did }, now)) { log('correction: reask'); track('correction', { signal: 'reask', app: prev.app, committed: false }); }
  else return null;
  return { said: prev.said, did: prev.did };
}

// from: the corrected turn {ask, wrong, app, screens, turn, correcting}. A second correction of the same chain (the
// answer that followed the pending one, see pendingStep) replaces its wrong; anything else commits it first.
function noteCorrection(signal, from, right = '') {
  if (!learningOn() || !from?.ask || !from.wrong) return;
  const p = pendingLesson, step = pendingStep(p, from);
  if (step === 'commit') commitLesson('next');
  else if (step === 'replace') {
    log(`correction: ${signal} (replaces the pending lesson's wrong)`);
    track('correction', { signal: p.signal, app: p.app, committed: false });
    clearTimeout(p.timer);
    Object.assign(p, { signal, wrong: from.wrong, answered: false, fill: '', right: replacedRight(p, from.wrong, right) });
    return;
  }
  log(`correction: ${signal}`);
  const shots = from.screens || [];
  pendingLesson = { signal, app: from.app || '', ask: from.ask, wrong: from.wrong, right: String(right || '').slice(0, 100), shot: store.get().learnShots ? shots.find(x => x.hasCursor) || shots[0] || null : null, answered: false, fill: '', timer: null };
}

// The next turn in the pending lesson's app finished: its label (or first sentence) fills an empty right.
function lessonAnswered(turn, key, fill) {
  const p = pendingLesson;
  if (!p || p.answered || (p.app && key !== p.app)) return;
  Object.assign(p, { answered: true, answerTurn: turn, fill });
  p.timer = setTimeout(() => commitLesson('quiet'), COMMIT_MS);
}

// why: quiet (60 s with no other correction), next (a correction of something else), session or quit (as it is).
function commitLesson(why) {
  const p = pendingLesson; pendingLesson = null;
  if (!p) return;
  clearTimeout(p.timer);
  if (!learningOn()) return;
  const right = p.right || (p.fill && p.fill.toLowerCase() !== p.wrong.toLowerCase() ? p.fill : '');
  const lessonRow = { kind: 'lesson', app: p.app, ask: p.ask, wrong: p.wrong, right };
  const twin = mergeTarget(learned.list(), lessonRow);
  let row = twin ? learned.update(twin.id, { hits: twin.hits + 1, ...(right && { right }) }) : learned.add(lessonRow);
  if (!row) return;
  if (!twin && p.shot && store.get().learnShots) row = keepShot(row, p.shot) || row;
  track('learn', { what: 'lesson', op: twin ? 'merge' : 'add', by: 'auto' });
  track('correction', { signal: p.signal, app: p.app, committed: true });
  log(`learned: lesson ${twin ? 'merged' : 'added'} (${why}, ${row.app || 'everywhere'}): "${row.ask}" not "${row.wrong}"${row.right ? `, wanted "${row.right}"` : ''}`);
  if (why !== 'quit' && mode === 'idle' && !listening) { caption('buddy', HINTS.noted); earcon('done'); } // caption only, no speech
}

// The corrected turn's screen (the display under the cursor) as <id>.jpg, at most 1280 px wide, inside userData.
function keepShot(row, shot) {
  try {
    let img = shot.image || nativeImage.createFromDataURL(shot.url);
    if (img.getSize().width > SHOT_WIDTH) img = img.resize({ width: SHOT_WIDTH });
    fs.mkdirSync(shotsDir(), { recursive: true });
    fs.writeFileSync(path.join(shotsDir(), `${row.id}.jpg`), img.toJPEG(80));
    const r = learned.update(row.id, { shot: `${row.id}.jpg` });
    pruneShots();
    return r;
  } catch (err) { log(`learned shot not kept: ${err.message}`); return null; }
}

// Shots past 30 days, beyond the newest 30 or with no lesson go (all: every one, when learnShots is turned off).
// A lesson that lets go of its shot keeps its text.
function pruneShots(all = false) {
  if (!learned || SNAPSHOT) return;
  let names = [];
  try { names = fs.readdirSync(shotsDir()); } catch { return; }
  const files = names.map(name => { try { return { name, at: fs.statSync(path.join(shotsDir(), name)).mtimeMs }; } catch { return null; } }).filter(Boolean);
  const lessons = learned.list().filter(r => r.kind === 'lesson' && r.shot);
  const p = all ? { orphans: names, lessons: lessons.map(r => r.id) } : shotsToPrune(files, lessons);
  for (const id of p.lessons) learned.update(id, { shot: '' }); // update deletes the file
  for (const n of p.orphans) try { fs.unlinkSync(path.join(shotsDir(), n)); } catch {}
  if (p.orphans.length || p.lessons.length) log(`learned shots pruned: ${p.lessons.length} with a lesson, ${p.orphans.length} orphaned`);
}

// A loop that went wrong (reject, stop, failure, re-plan) is no recipe run, and a recipe it used is demoted once.
function loopTrouble(why) {
  if (act.troubled) return;
  act.troubled = true;
  const r = act.route && learningOn() ? learned.list().find(x => x.id === act.route.id) : null;
  act.route = null;
  if (!r) return;
  const next = promote(r, 'fail');
  if (next) learned.update(r.id, { fails: next.fails, clean: next.clean, status: next.status });
  else learned.forget(r.id);
  track('learn', { what: 'recipe', op: next ? 'demote' : 'forget', by: 'auto' });
  log(`learned: recipe ${next ? 'demoted' : 'dropped'} (${why}): ${r.goal}`);
}

// A clean finished loop in a known app: a new draft recipe, or a run of the one like it (trusted from 3 clean runs).
function captureRoute() {
  const where = act.app || turnApp;
  const run = learningOn() && where.key ? recipeFrom({ goal: act.goal, steps: act.steps, finished: act.state === 'done', troubled: !!act.troubled }) : null;
  if (!run) return;
  const u = recipeUpdate(learned.list(), where.key, run);
  const r = u.add ? learned.add(u.add) : learned.update(u.id, u.patch);
  if (!r) return;
  track('learn', { what: 'recipe', op: u.add ? 'add' : 'promote', by: 'auto' });
  log(`learned: recipe ${u.add ? 'added' : `run ${r.clean}`} (${where.key}, ${r.steps.length} steps): ${r.goal}`);
  if (u.trusted) caption('buddy', `Learned: ${r.goal} in ${where.name || r.app}.`, true); // the done earcon follows the wrap-up
}

// ---------- the Learned tab (SPEC §11.9) ----------
// Every handler returns the new list; any write to the store reaches open panels as 'learned' (coalesced, so a
// turn's touch and count send one list, after the turn has started).
let learnedTimer = null;
const learnedChanged = () => { clearTimeout(learnedTimer); learnedTimer = setTimeout(() => broadcast('learned', learned.list()), 250); };
const learnedList = () => (learned ? learned.list() : []);
// What the panel may change: a rule's text, a lesson's right, an app's level (which pins it).
function editLearned({ id, text, right, level } = {}) {
  const r = learned?.list().find(x => x.id === id);
  if (!r) return learnedList();
  const patch = r.kind === 'rule' && typeof text === 'string' && text.trim() ? { text }
    : r.kind === 'lesson' && typeof right === 'string' ? { right }
      : r.kind === 'app' && ['new', 'familiar', 'expert'].includes(level) ? { level, pinned: true } : null;
  if (patch && !vault.looksSecret(text || right || '') && learned.update(id, patch)) {
    track('learn', { what: r.kind, op: 'edit', by: 'panel' });
    log(`learned ${r.kind} ${id} edited (panel)`);
  }
  return learnedList();
}
ipcMain.handle('learned:list', () => learnedList());
ipcMain.handle('learned:update', (_e, change) => editLearned(change));
ipcMain.handle('learned:forget', (_e, id) => {
  const r = learned?.forget(id);
  if (r) { track('learn', { what: r.kind, op: 'forget', by: 'panel' }); log(`learned ${r.kind} ${id} forgotten (panel)`); }
  return learnedList();
});
ipcMain.handle('learned:clear', () => {
  if (!learned) return [];
  const n = learned.list().length;
  learned.clear();
  if (pendingLesson) { clearTimeout(pendingLesson.timer); pendingLesson = null; }
  track('learn', { op: 'clear', by: 'panel', count: n });
  log(`learned: everything forgotten (panel, ${n} rows)`);
  return [];
});
// "Check what I've learned" (SPEC §11.7): up to 10 lessons with a shot, newest first, one model call each on the
// talk brain, never while a turn runs (a turn that starts mid-check takes the brain and ends the run).
let checking = false;
const CHECK_MAX = 10;
ipcMain.handle('learned:check', async () => {
  if (!learningOn() || checking || mode !== 'idle' || listening) return learnedList(); // the switch off: nothing goes to the model
  checking = true;
  const at = Date.now(), names = Object.fromEntries(learned.list().filter(r => r.kind === 'app').map(r => [r.app, r.name]));
  const lessons = learned.list().filter(r => r.kind === 'lesson' && r.shot).sort((a, b) => b.created - a.created).slice(0, CHECK_MAX);
  const results = [];
  try {
    for (const l of lessons) {
      if (mode !== 'idle' || listening) break;
      const use = brainFor('talk');
      const c = await selfCheck(l, brain, shotsDir(), { appName: names[l.app] || '', ask: use ? { model: use.model, effort: use.effort, serviceTier: use.serviceTier } : {} }).catch(err => { log(`learned check failed: ${err.message}`); return null; });
      if (!c) { if (mode !== 'idle' || listening) break; continue; }
      results.push(c.result);
      learned.update(l.id, { checked: { at, result: c.result } });
      log(`learned: lesson check ${l.id} ${c.result}: ${c.label}`);
    }
  } finally { checking = false; }
  const held = results.filter(r => r !== 'fail').length;
  log(`learned check: ${held} of ${results.length} held (${lessons.length} with a shot)`);
  if (results.length) track('learn', { what: 'lesson', op: 'check', by: 'panel', count: results.length });
  return learnedList();
});

// ---------- teach mode ----------
// "teach me how to ..." starts a lesson: Buddy plans short steps, coaches one at a time and checks each
// one. Screenshots go to Codex only for the plan, coaching and checks; in between, a 160x90 grayscale
// thumbnail every 4 s notices when the user did something and the screen has settled.
const WATCH_MS = 4000, DIFF_CHANGED = 6, LESSON_DONE_MS = 8000;
const lesson = createLesson();
let lessonOffered = false, lessonDoneTimer = null, watch = null;

function lessonInfo() {
  if (lesson.state === 'off') return null;
  const steps = lesson.steps, finished = lesson.state === 'done';
  return { state: lesson.state, goal: lesson.goal, steps, step: lesson.step + 1, total: steps.length, title: steps[lesson.step] || lesson.goal, done: steps.map((_, i) => finished || i < lesson.step) };
}

// Applies a lesson event and carries out its effects. ctx: {said, screens, turn} when the event comes
// from what the user just said (its screenshots are reused), extra: lines to say after the current answer.
function lessonEvent(type, data = {}, ctx = {}) {
  const was = lesson.state, step = lesson.step + 1, total = lesson.steps.length;
  const r = lesson.dispatch(type, data);
  if (!r) { log(`lesson: ${type} ignored while ${lesson.state}`); return null; }
  if (type === 'verdict' && (data.result === 'pass' || data.result === 'fail')) track('teach', { step, total, result: data.result });
  if (type === 'stop' && was !== 'done') track('teach', { step, total, result: 'abandon' });
  log(`lesson ${type} -> ${r.state}${lesson.steps.length ? ` (step ${lesson.step + 1}/${lesson.steps.length})` : ''}${r.effects.length ? ` [${r.effects.join(', ')}]` : ''}`);
  clearTimeout(lessonDoneTimer);
  if (r.state === 'done') lessonDoneTimer = setTimeout(() => lessonEvent('stop'), LESSON_DONE_MS); // the tracker shows the finish, then goes
  broadcast('lesson', lessonInfo());
  pushState();
  syncWatch();
  for (const e of r.effects) {
    if (e === 'askPlan') lessonCall('teach-plan', ctx);
    if (e === 'askCoach') lessonCall('teach-coach', ctx);
    if (e === 'askCheck') lessonCall('teach-check', ctx);
    if (e === 'startAct') lessonAct(ctx);
    if (e === 'speakHint' && !ctx.spoke && data.hint) ctx.extra?.push(data.hint);
    if (e === 'offerDo') { lessonOffered = true; ctx.extra?.push('Want me to do this step for you? Just say do it.'); }
    if (e === 'celebrate' && !ctx.spoke) ctx.extra?.push('You did it, that was the last step!');
  }
  return r;
}

// One lesson call to Codex, as a normal turn with its MODE. Without the user's own fresh turn (an
// auto-check, a step Buddy just did) it starts a turn and takes fresh screenshots.
async function lessonCall(kind, { said = '', screens = null, turn = null } = {}) {
  if (turn == null || turn !== turnSeq) { turn = ++turnSeq; screens = null; clearPoint(); clearMarks(); }
  if (watch) watch.lastCheckAt = Date.now();
  if (!screens) {
    setMode('thinking');
    screens = await captureScreens().catch(err => { log(`capture failed: ${err.message}`); return []; });
    if (turn !== turnSeq) return;
  }
  log(`lesson call: ${kind}`);
  await runTurn(said, screens, turn, kind, { lesson: { goal: lesson.goal, steps: lesson.steps, step: lesson.step } });
}

// "do it": the current step goes to the act loop (each action still needs Enter or a yes); when the loop
// ends the step is checked, and if it is stopped the lesson goes back to coaching.
async function lessonAct({ screens = null, turn = null } = {}) {
  const access = store.get().access;
  if (access === 'look') { lessonEvent('actionCancelled'); return say("I'm on Look only, so I can't click or type. Change the access level if you want me to."); }
  if (turn == null || turn !== turnSeq) { turn = ++turnSeq; screens = null; }
  if (!screens) { setMode('thinking'); screens = await captureScreens().catch(() => []); if (turn !== turnSeq) return; }
  const goal = `${lesson.steps[lesson.step]} (step ${lesson.step + 1} of the lesson "${lesson.goal}")`;
  log(`lesson: Buddy does step ${lesson.step + 1}`);
  if (access === 'plan') return runTurn(planGoalText(goal), screens, turn, 'act-plan', { goal }); // plan first, approved once
  await runTurn(actGoalText(goal, [], ACT_MAX), screens, turn, 'act', { goal });
}

// What the user said during a lesson. Short commands steer it; anything else is a question about the step.
function teachTurn(text, screens, turn) {
  const cmd = teachCommand(text, { offered: lessonOffered });
  lessonOffered = false;
  log(`lesson command: ${cmd}`);
  if (cmd === 'stop') { lessonEvent('stop'); return say('Okay, lesson over.'); }
  // A call this press cut off never answered: settle it first.
  if (lesson.state === 'checking') lesson.dispatch('verdict', { result: 'unsure' });
  if (lesson.state === 'doing') lesson.dispatch('actionCancelled');
  const ctx = { said: text, screens, turn };
  if (lesson.state === 'planning') return lessonCall('teach-plan', ctx); // the plan never arrived: ask again
  if (cmd === 'question') return lessonCall('teach-coach', ctx);
  const r = lessonEvent(cmd, { trigger: 'voice' }, ctx);
  if (!r) return lessonCall('teach-coach', ctx);
  if (r.state === 'done') say('That was the last step. Lesson done!');
}

// The end of a teach-* answer: PLAN starts the steps, CHECK is the verdict. Returns lines to say after it.
function lessonAnswer(kind, parser, spoke) {
  const extra = [], ctx = { spoke, extra };
  const plan = parser.teach.find(t => t.kind === 'plan'), check = parser.teach.find(t => t.kind === 'check');
  if (kind === 'teach-plan' && lesson.state === 'planning') {
    if (!plan || !lessonEvent('plan', { title: plan.title, steps: plan.steps })) {
      log('lesson: the answer had no plan');
      lessonEvent('stop');
      if (!spoke) extra.push("Sorry, I couldn't make a plan for that.");
    }
  } else if (kind === 'teach-check' && lesson.state === 'checking') {
    lessonEvent('verdict', check ? { result: check.result, hint: check.hint } : { result: 'unsure', hint: '' }, ctx);
  } else if (lesson.state === 'coaching') lesson.dispatch('coached');
  return extra;
}

// A lesson call failed (the turn's hint already says why): don't leave the lesson waiting for it.
function lessonFailed() {
  if (lesson.state === 'planning') lessonEvent('stop');
  if (lesson.state === 'checking') lessonEvent('verdict', { result: 'unsure', hint: '' });
}

// Cheap watcher: grayscale thumbnails of the cursor's display. A change that then settles while Buddy is
// quiet triggers a check (shouldAutoCheck adds the 15 s gap and the 30-check budget).
// The same watcher clears Learner mode's kept drawings once the user has done something (a change that settles);
// a lesson owns it while one runs. Never two watchers.
function syncWatch() {
  const kind = lesson.active() ? 'lesson' : marksKept ? 'marks' : null;
  if (watch && watch.kind !== kind) stopWatch();
  if (kind && !watch) watch = { kind, timer: setInterval(watchTick, WATCH_MS), prev: null, changedAt: null, stillSince: Date.now(), lastCheckAt: Date.now(), busy: false };
}
function stopWatch() { if (watch) clearInterval(watch.timer); watch = null; }
async function watchTick() {
  const w = watch;
  if (!w || w.busy || (w.kind === 'lesson' && lesson.state !== 'coaching')) return;
  w.busy = true;
  try {
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 160, height: 90 } });
    const src = sources.find(s => String(s.display_id) === String(d.id)) || sources[0];
    if (!src || watch !== w) return;
    const frame = grayscale(src.thumbnail.toBitmap()), now = Date.now();
    if (w.prev && frameDiff(w.prev, frame) > DIFF_CHANGED) { w.changedAt = now; w.stillSince = now; }
    w.prev = frame;
    const busy = mode !== 'idle' || act.active();
    if (w.kind === 'marks') {
      if (!busy && !listening && w.changedAt != null && now - w.stillSince >= AUTO.stillMs) { log('learner: the screen changed and settled, clearing the drawings'); clearMarks(); }
      return;
    }
    if (shouldAutoCheck({ now, lastCheckAt: w.lastCheckAt, changedAt: w.changedAt, stillMs: now - w.stillSince, checks: lesson.checks, speaking: busy, listening, state: lesson.state })) {
      log('lesson auto-check: the screen changed and settled');
      lessonEvent('check', { trigger: 'auto' });
    }
  } catch (err) { log(`lesson watch failed: ${err.message}`); } finally { w.busy = false; }
}

ipcMain.handle('lesson:get', () => lessonInfo());
ipcMain.handle('lesson:stop', () => { if (lesson.state !== 'off') { lessonEvent('stop'); log('lesson stopped from the panel'); } return null; });

// ---------- codex agents ----------
// [TASK:...] runs a background `codex exec` sandboxed to the chosen folder, after the same approval as an
// action. Progress goes to captions (at most every 3 s, only while Buddy is idle) and the panel; the result
// is spoken once Buddy is idle.
const AGENT_CAPTION_MS = 3000;
let pendingTasks = null, taskQueue = [], agentCaptionAt = 0; // pendingTasks: waiting for a folder; taskQueue: a batch's next tasks
const agentNews = [];
// Buddy's own state, the vault (even with vault memory off) and Codex's home are never an agent's workspace.
const agentProtected = () => [app.getPath('userData'), vault.resolveVault(store.get().vaultPath, { home: app.getPath('home') }),
  process.env.CODEX_HOME || path.join(app.getPath('home'), '.codex'), process.env.CLAUDE_CONFIG_DIR || path.join(app.getPath('home'), '.claude')];
const folderRules = () => ({ home: app.getPath('home'), env: process.env, protect: agentProtected() });
// A folder may hold agents only while it is in the user's list (settings.agentFolders) and passes the blocklist.
const agentFolderProblem = (folder = store.get().agentFolder) => allowedAgentFolder(folder, store.get().agentFolders, folderRules());
// A folder was removed (or what agents must not touch changed): queued and running tasks there stop, and an agent
// offer still waiting for approval there is withdrawn. Nothing keeps working in a folder the user took away.
function stopDisallowedAgents() {
  const stopped = agents.recheck();
  const a = act.action, offered = act.active() && a?.kind === 'task' ? (a.batch || [a]) : [];
  const withdraw = offered.some(t => agentFolderProblem(t.folder));
  if (withdraw) abortAct('agent folder removed', '');
  if (stopped.length || withdraw) {
    log(`agent folder no longer allowed: ${stopped.length} task${stopped.length === 1 ? '' : 's'} stopped${withdraw ? ', offer withdrawn' : ''}`);
    showHint(stopped.length ? `Stopped ${stopped.length} agent task${stopped.length === 1 ? '' : 's'} in that folder` : 'Withdrew the agent offer for that folder', 3500);
  }
}

// Starts in the folder that was shown and approved; network only if it was on then and still is. In a git repo
// the task gets its own worktree and branch (src/worktree.js), so the user's checkout is untouched until they
// merge. Starts run one after another: each worktree is named by the id the task is about to get.
const worktreeRoot = () => path.join(process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'), 'cursor-buddy', 'worktrees');
let agentStarts = Promise.resolve();
// A follow-up of a task whose worktree was never merged or discarded continues in that worktree (continuedWorktree).
function startAgent(a) {
  const folder = a.folder, network = !!a.network && store.get().agentNetwork, why = agentFolderProblem(folder);
  if (why) return Promise.reject(new Error(`agent folder: ${why}`));
  // A local task starts only on the address and model it was approved with, and only if Settings still allow them.
  if (a.provider === 'local') {
    const now = localTarget(store.get());
    if (now.error) return Promise.reject(new Error(now.error));
    if (now.url !== a.endpoint || now.model !== a.model) return Promise.reject(new Error('the local model settings changed since you approved this task: ask again'));
  }
  const carried = a.worktree ? continuedWorktree(a) : null;
  if (carried?.error) return Promise.reject(new Error(carried.error));
  const run = agentStarts.then(async () => {
    const worktree = carried || await prepareWorktree({ folder, id: agents.nextId(), root: worktreeRoot(), git: runGitLong, log });
    if (carried) { agents.resolve(a.parentId, 'continued'); log(`agent ${a.parentId} worktree continued by its follow-up`); }
    agents.start({ title: a.title, instructions: a.instructions, folder, network, tier: a.tier, model: a.model, effort: a.effort, worktree, parentId: a.parentId, origin: a.origin, note: a.note, context: a.context, noUndo: !!a.noUndo, backend: a.provider || 'codex', endpoint: a.endpoint, endpointLan: a.endpointLan });
    track('feature', { name: 'agent' });
  });
  agentStarts = run.catch(() => {});
  return run;
}

// The worktree a follow-up continues in: only its parent's, only while the parent still waits for merge or
// discard, only one Buddy made (under worktreeRoot), and only while it is still on disk.
function continuedWorktree(a) {
  const parent = a.parentId ? agents.get(a.parentId) : null, wt = a.worktree;
  const same = parent?.worktree && wt && parent.worktree.worktree === wt.worktree && parent.worktree.branch === wt.branch;
  if (!same || parent.resolved) return { error: 'its earlier changes were merged or discarded since: follow up again' };
  const root = path.resolve(worktreeRoot()) + path.sep;
  if (!path.resolve(wt.worktree).startsWith(root) || !fs.existsSync(wt.workdir)) return { error: 'its worktree is gone: discard it, then follow up again' };
  return parent.worktree;
}

function openAgentCard() {
  if (!panel || SNAPSHOT || SELFTEST) return;
  showPanel();
  panel.webContents.send('panel-focus', 'agent');
}

// Dev mode's TASK tags of one answer -> the action offered now; the rest wait in taskQueue (policy.splitTasks).
function taskBatch(tasks, goal) {
  const { first, rest } = splitTasks(tasks.filter(Boolean), store.get().access);
  taskQueue = rest;
  if (!first?.batch) return first;
  const a = { ...first, goal, displayId: screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id };
  a.label = actionLabel(a);
  return a;
}

// Offers a task outside a model turn (a batch's next one, a waiting one, Retry) through the same policy.
function offerTask(a, ask, tell) {
  a.label = actionLabel(a);
  proposeAction(a);
  if (!act.active()) { taskQueue = []; return false; } // blocked (Look only)
  awaitApproval();
  say(a.decision === 'ask' ? ask : tell);
  return true;
}
function offerNextTask(before = '') {
  if (!taskQueue.length || act.active()) return before ? say(before) : null;
  const a = taskQueue.shift();
  offerTask(a, `${before} Next: shall I start the agent on ${a.title}?`.trim(), `${before} Next: starting the agent on ${a.title}.`.trim());
}

// A folder was just chosen: offer the task(s) that were waiting for one, like any other action.
function reofferTask() {
  if (!pendingTasks || act.active() || listening) return;
  const list = pendingTasks.map(t => ({ ...t, folder: store.get().agentFolder, network: store.get().agentNetwork && AGENT_BACKENDS[t.provider || 'codex']?.network !== false }));
  pendingTasks = null;
  const a = taskBatch(list, list[0].goal);
  offerTask(a, a.batch ? `Got it. Shall I start these ${a.batch.length} agents?` : `Got it. Shall I start the agent on ${a.title}?`, `Got it. Starting the agent on ${a.title}.`);
}

// The board strip and the panel: running and queued now, done and failed since midnight.
function boardCounts() {
  const c = { running: 0, queued: 0, done: 0, failed: 0, needs: 0 }, today = new Date().setHours(0, 0, 0, 0);
  const list = agents ? agents.list() : [];
  for (const t of list) {
    if (t.status === 'running' || t.status === 'queued') c[t.status]++;
    else if (AGENT_WAITING.includes(t.status) && !list.some(x => x.parentId === t.id)) c.needs++; // blocked or needs you, not yet followed up
    else if ((t.status === 'done' || t.status === 'failed') && t.endedAt >= today) c[t.status]++;
  }
  return c;
}

// Dev mode: the newest agent handoffs for the work folder go into the turn, from the vault (the coordination
// layer); without vault memory, from Buddy's own task list.
function devHandoffs() {
  const folder = store.get().agentFolder;
  if (!folder) return [];
  if (vaultRoot) return vault.agentHandoffs(vaultRoot, folder, 3);
  return agents.list().filter(t => t.folder === folder && AGENT_ENDED.includes(t.status)).slice(-3).reverse()
    .map(t => ({ title: `${t.title} (${t.status})`, lines: [firstSentences(t.summary), t.files.length ? `Files changed (${t.filesChanged}): ${t.files.slice(0, 10).join(', ')}` : ''].filter(Boolean) }));
}

// "review the last agent's diff": a text-only MODE: review turn over the last finished task's changes. git is
// only ever asked to read (gitDiff); outside a git repo the changed-file list stands in.
const gitRunner = timeout => args => new Promise((resolve, reject) => execFile('git', args, { windowsHide: true, timeout, maxBuffer: 4 << 20 }, (err, out) => (err ? reject(err) : resolve(out))));
const runGit = gitRunner(10_000), runGitLong = gitRunner(120_000); // long: worktree add, merge
async function reviewLastAgent(said, turn) {
  const reviewable = x => x && AGENT_ENDED.includes(x.status) && x.status !== 'cancelled';
  const focused = agentFocused() ? agents.get(agentFocus.id) : null; // "review the changes" right after its result card
  const pick = reviewable(focused) ? focused : agents.list().filter(reviewable).sort((a, b) => a.endedAt - b.endedAt).pop();
  if (!pick) return say("There's no finished agent task to review yet.");
  const t = agents.get(pick.id); // with its instructions, commands and review: the goal the review judges it by
  const dir = t.worktree && !t.resolved ? t.worktree.workdir : t.folder; // still in its worktree until merged
  const diff = fs.existsSync(dir) ? await gitDiff(dir, runGit) : null;
  focusAgent(t.id);
  if (turn !== turnSeq) return;
  log(`review: ${t.id} (${diff == null ? 'changed-file list' : 'git diff'})`);
  track('feature', { name: 'review' });
  await runTurn(reviewText(t, diff), [], turn, 'review', { said });
}

const agentsTracked = new Set();
function onAgentUpdate(u) {
  if (u.status === 'running' && !agentsTracked.has(`${u.id}:start`)) { agentsTracked.add(`${u.id}:start`); audit('agent', { phase: 'start', backend: u.backend, tier: u.tier, model: u.model || undefined }); }
  if (AGENT_ENDED.includes(u.status) && !agentsTracked.has(`${u.id}:end`)) {
    agentsTracked.add(`${u.id}:end`);
    audit('agent', { phase: 'end', outcome: u.status, durationMs: u.startedAt ? u.endedAt - u.startedAt : 0, filesChanged: u.filesChanged || 0, cancelled: u.status === 'cancelled', backend: u.backend });
    if (u.status !== 'cancelled' || u.startedAt) agentHandoff(u);
    settleAgent(u);
  }
  broadcast('agents', agents.list());
  if (agents.list().filter(t => t.status === 'running').length !== trayRunning) refreshTray(); // the header counts them
  pushState();
  if (u.status === 'running' && mode === 'idle' && !listening && Date.now() - agentCaptionAt >= AGENT_CAPTION_MS) {
    agentCaptionAt = Date.now();
    caption('buddy', `agent: ${u.last}`);
  }
  flushAgentNews();
}

// A task ended: a worktree it changed nothing in goes at once; a finished or failed task is reviewed against
// its instructions and evidence (src/agent-review.js), then announced with its result card (once Buddy is free).
// A doubtful result is never announced as plain success: Buddy says what is missing and offers a follow-up.
async function settleAgent(u) {
  const changed = u.worktree ? await worktreeChanges(u.worktree, runGit) : null;
  if (u.worktree && !changed) { await removeWorktree(u.worktree, runGitLong); agents.resolve(u.id, 'empty'); log(`agent ${u.id} worktree removed (no changes)`); }
  if (u.snapshot?.dir && !u.resolved) { // in place: an undo copy it changed nothing against goes at once
    const n = snapshots.changes(u.snapshot.dir);
    if (n === 0) { dropUndo(u.id, 'empty'); log(`agent ${u.id} undo copy removed (no changes)`); }
    pruneUndo();
  }
  let doubt = '';
  if (u.status === 'done' || u.status === 'failed') {
    const t = agents.get(u.id), review = reviewTask(t, { changed: u.worktree ? changed || 0 : null });
    agents.setReview(u.id, review);
    log(`agent ${u.id} review: ${review.verdict}${review.gaps.length ? ` (${review.gaps.length} gap${review.gaps.length === 1 ? '' : 's'})` : ''}`);
    audit('agent', { phase: 'review', verdict: review.verdict, gaps: review.gaps.length });
    doubt = reviewSpeech(t, review);
  }
  if (u.status === 'done') agentNews.push({ id: u.id, line: doubt ? `"${u.title}" ended. ${doubt}` : `Done with "${u.title}". ${firstSentences(u.summary)}`.trim() });
  if (u.status === 'failed') agentNews.push({ id: u.id, line: `Couldn't finish "${u.title}".${doubt ? ` ${doubt}` : ''}` });
  const said = (text, n) => { const t = firstSentences(text, n); return /[.!?]$/.test(t) ? t : `${t}.`; };
  if (u.status === 'blocked') agentNews.push({ id: u.id, line: `"${u.title}" is blocked: ${said(u.blocker, 1)} Once that's sorted, follow up from the Tasks tab.` });
  if (u.status === 'needs-you') agentNews.push({ id: u.id, line: `"${u.title}" needs you: ${said(u.blocker, 2)} Answer it with Follow up in the Tasks tab.` });
  flushAgentNews();
}

// The result card: when a task is announced, the plan card beside the buddy shows its title, summary, what changed
// and what to say next, for RESULT_CARD_MS. The overlay never takes clicks, so its choices are voice ("merge it",
// "discard it", "review the changes") and the Tasks tab's buttons. focusAgent marks the task that "it" means.
const RESULT_CARD_MS = 20_000, AGENT_FOCUS_MS = 120_000;
let resultCardTimer = null, resultCardUp = false, agentFocus = null;
function focusAgent(id) { agentFocus = { id, at: Date.now() }; }
const agentFocused = () => agentFocus && Date.now() - agentFocus.at < AGENT_FOCUS_MS;
function showResultCard(id) {
  const t = agents.get(id);
  if (!t || act.active()) return;
  const open = t.worktree && !t.resolved, undoable = undoOpen(t) && !t.worktree;
  const meta = [t.filesChanged ? `${t.filesChanged} file${t.filesChanged === 1 ? '' : 's'} changed` : open ? '' : 'No files changed', open ? `branch ${t.worktree.branch}` : undoable ? 'undo available' : ''].filter(Boolean).join(' · ');
  const doubt = t.review && t.review.verdict !== 'ok';
  const lines = [firstSentences(t.summary, 2) || t.last, ...(doubt ? t.review.gaps.slice(0, 2).map(g => `⚠ ${g}`) : []), meta].filter(Boolean);
  const foot = doubt ? (open ? 'Say "follow up" · "review the changes" · "merge it" · "discard it"' : undoable ? 'Say "follow up" · "undo it"' : 'Say "follow up" · details in the Tasks tab')
    : open ? 'Say "merge it" · "discard it" · "review the changes"' : undoable ? 'Say "undo it" · "review the changes" · Keep in the Tasks tab' : 'Details in the Tasks tab';
  const head = doubt ? (t.review.verdict === 'incomplete' ? 'Not finished' : 'Needs a check') : { done: 'Done', blocked: 'Blocked', 'needs-you': 'Needs you' }[t.status] || 'Stopped';
  const displayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
  overlays.get(displayId)?.win.webContents.send('plan-pending', { title: `${head}: ${t.title}`, lines, foot: AGENT_WAITING.includes(t.status) && !open ? 'Follow up in the Tasks tab' : foot, tone: 'tell' });
  resultCardUp = true; focusAgent(id);
  clearTimeout(resultCardTimer); resultCardTimer = setTimeout(clearResultCard, RESULT_CARD_MS);
}
function clearResultCard() {
  clearTimeout(resultCardTimer);
  if (resultCardUp && !act.active()) toOverlays('action-clear');
  resultCardUp = false;
}

// ---------- undo for tasks that ran in place (src/snapshot.js) ----------
// A task without a worktree (the folder isn't a git repo, or has no commit yet) is copied to <userData>/snapshots
// before it runs; Undo puts back what it changed, Keep drops the copy. At most UNDO_MAX copies and UNDO_BYTES in
// total are kept: older ones are dropped (the task then shows its changes as kept) and the log says so.
const UNDO_MAX = 10, UNDO_BYTES = 2 * 1024 ** 3;
const undoRoot = () => path.join(app.getPath('userData'), 'snapshots');
const undoOpen = t => !!(t && t.snapshot?.dir && !t.resolved && AGENT_ENDED.includes(t.status));
function dropUndo(id, how) {
  const t = agents.get(id);
  if (t?.snapshot?.dir) snapshots.remove(t.snapshot.dir);
  if (t?.snapshot) agents.setSnapshot(id, { ...t.snapshot, dir: '' });
  if (how) agents.resolve(id, how);
}
// Keeps the newest open copies within the limits, and deletes copy folders no task points to.
function pruneUndo() {
  let n = 0, bytes = 0;
  for (const t of agents.list().filter(undoOpen).sort((a, b) => b.endedAt - a.endedAt)) {
    n++; bytes += t.snapshot.bytes || 0;
    if (n > UNDO_MAX || bytes > UNDO_BYTES) { dropUndo(t.id, 'kept'); log(`agent ${t.id} undo copy dropped (over ${UNDO_MAX} copies or ${UNDO_BYTES / 1024 ** 3} GB)`); }
  }
  const live = new Set(agents.list().filter(t => t.snapshot?.dir || !AGENT_ENDED.includes(t.status)).map(t => t.id)); // a copy being taken too
  snapshots.prune(undoRoot(), live);
}
function undoTask(id) {
  const t = agents.get(id);
  if (!undoOpen(t)) return { error: 'nothing to undo', speech: "There's no agent work waiting to undo." };
  if (agents.busy(t.folder)) return { error: 'busy', speech: 'Another task is changing that folder right now. Undo it once that one finishes.' };
  const r = snapshots.restore(t.folder, t.snapshot.dir);
  log(`agent ${id} undo: ${r.error || `${r.restored} restored, ${r.removed} removed, ${r.kept.length} changed since (kept), ${r.failed.length} failed${r.unsure ? ', no end record' : ''}`}`);
  audit('agent', { phase: 'undo', ok: !r.error, restored: r.restored || 0, removed: r.removed || 0, kept: r.kept?.length || 0, failed: r.failed?.length || 0 });
  if (r.error) return { error: r.error, speech: snapshots.restoreSpeech(r) };
  dropUndo(id, 'undone');
  return { ok: true, speech: snapshots.restoreSpeech(r) };
}
function keepTask(id) {
  const t = agents.get(id);
  if (!undoOpen(t)) return { error: 'nothing to keep', speech: "There's no agent work waiting for you to keep." };
  dropUndo(id, 'kept');
  log(`agent ${id} kept (undo copy removed)`);
  return { ok: true, speech: "Kept. The changes stay in your folder." };
}

// The task "merge it" / "discard it" means: the focused one while it is recent and still open, else the newest
// open one. A task that ran in place is open while its undo copy waits: merge keeps it, discard undoes it.
function openAgentTask() {
  const open = t => t && (t.worktree || t.snapshot?.dir) && !t.resolved && AGENT_ENDED.includes(t.status);
  const focused = agentFocused() ? agents.get(agentFocus.id) : null;
  return open(focused) ? focused : agents.list().filter(open).sort((a, b) => a.endedAt - b.endedAt).pop() || null;
}
async function mergeTask(id) {
  const t = agents.get(id);
  if (undoOpen(t) && !t.worktree) return keepTask(id);
  // Merging writes into the folder: never into one the user has since removed, nor while an in-place task runs there.
  const why = t?.worktree && !t.resolved ? agentFolderProblem(t.folder) : null;
  if (why) return { error: 'folder', speech: `I can't merge into that folder: ${why}. Discard it, or add the folder again first.` };
  if (t?.worktree && agents.busy(t.folder)) return { error: 'busy', speech: 'Another task is changing that folder right now. Merge once that one finishes.' };
  if (!t?.worktree || t.resolved || ['queued', 'running'].includes(t.status)) return { error: 'nothing to merge', speech: "There's no agent work waiting to merge." };
  const release = agents.lock(t.folder);
  let r; try { r = await mergeWorktree(t.worktree, t.title, runGitLong); } finally { release(); }
  log(`agent ${id} merge: ${r.ok ? `ok, ${r.files} files` : `${r.error}${r.detail ? ` (${r.detail})` : ''}`}`);
  if (r.ok) agents.resolve(id, 'merged');
  if (r.error === 'nothing') { await removeWorktree(t.worktree, runGitLong); agents.resolve(id, 'empty'); }
  return { ...r, speech: mergeSpeech(r, t.worktree.branch) };
}
async function discardTask(id) {
  const t = agents.get(id);
  if (undoOpen(t) && !t.worktree) return undoTask(id);
  if (!t?.worktree || t.resolved || ['queued', 'running'].includes(t.status)) return { error: 'nothing to discard', speech: "There's no agent work waiting to discard." };
  await removeWorktree(t.worktree, runGitLong);
  agents.resolve(id, 'discarded');
  log(`agent ${id} discarded`);
  return { ok: true, speech: 'Discarded. Your folder is unchanged.' };
}
async function agentCommand(cmd) {
  if (cmd === 'status') {
    const waiting = openAgentTask();
    if (waiting) focusAgent(waiting.id);
    return say(statusSpeech(agents.list()));
  }
  if (cmd === 'followup') {
    const t = followUpTarget();
    if (!t) return say("There's no finished agent task to follow up.");
    clearResultCard();
    const r = offerReviewFollowUp(t.id);
    return r.error ? say(r.error) : null;
  }
  const t = openAgentTask();
  if (!t) return say(`There's no agent work waiting to ${cmd}.`);
  clearResultCard();
  const r = await (cmd === 'merge' ? mergeTask(t.id) : discardTask(t.id));
  say(r.speech);
}

// The task "follow up" means: the focused one while it is recent, else the newest ended (done or failed) one.
function followUpTarget() {
  const ended = t => t && ['done', 'failed'].includes(t.status);
  const focused = agentFocused() ? agents.get(agentFocus.id) : null;
  return ended(focused) ? focused : agents.list().filter(ended).sort((a, b) => a.endedAt - b.endedAt).pop() || null;
}
// "Follow up" / Send back after Buddy's review: a follow-up whose added scope is what the review found missing
// (reviewNote), offered through offerFollowUp like any other follow-up, so followUpSpec checks the folder and
// network again and the new attempt never gets broader access than the user grants now. Unmerged work is not in
// the way: the follow-up continues in the same worktree and branch.
function offerReviewFollowUp(id, note = '') {
  const t = agents.get(id);
  if (!t || !['done', 'failed'].includes(t.status) || !t.instructions) return { error: 'There is nothing to follow up.' };
  const review = t.review || reviewTask(t);
  log(`agent ${id} review follow-up (${review.verdict}, ${review.gaps.length} gaps)`);
  return offerFollowUp(id, { note, review: reviewNote(review) });
}

// Each finished task (done, failed, or cancelled after it started) leaves one new handoff note in the vault.
function agentHandoff(u) {
  if (!vaultRoot) return;
  // Logged by id only: the note's file name holds the task title, which the diagnostics export must not carry.
  try { vault.writeAgentNote(vaultRoot, u); log(`vault write agent ${u.id} note ok`); track('vault', { kind: 'agent', ok: true }); }
  catch (err) { log(`vault write agent ${u.id} failed: ${err.message}`); track('vault', { kind: 'agent', ok: false }); }
}

// Speaks the next finished-agent line once Buddy is free (not listening, thinking, speaking or acting).
function flushAgentNews() {
  if (!agentNews.length || !engineHello || mode !== 'idle' || listening || act.active()) return;
  const { id, line } = agentNews.shift();
  say(line);
  showResultCard(id);
  if (line.startsWith('Done with')) chimeTurn = turnSeq; // after the announcement, the done earcon
}

ipcMain.handle('agents:list', () => agents.list());
ipcMain.handle('agents:cancel', (_e, id) => { log(`agent ${id} cancel requested`); return agents.cancel(id); });
ipcMain.handle('agents:open-folder', async (_e, id) => {
  const t = agents.get(id);
  if (!t) return { error: 'no such task' };
  const error = await shell.openPath(t.worktree && !t.resolved && fs.existsSync(t.worktree.workdir) ? t.worktree.workdir : t.folder);
  return error ? { error } : {};
});
ipcMain.handle('agents:merge', async (_e, id) => { clearResultCard(); const r = await mergeTask(id); return r.ok ? { said: r.speech } : { error: r.speech }; });
ipcMain.handle('agents:discard', async (_e, id) => { clearResultCard(); const r = await discardTask(id); return r.ok ? { said: r.speech } : { error: r.speech }; });
ipcMain.handle('agents:undo', (_e, id) => { clearResultCard(); const r = undoTask(id); return r.ok ? { said: r.speech } : { error: r.speech }; });
ipcMain.handle('agents:keep', (_e, id) => { clearResultCard(); const r = keepTask(id); return r.ok ? { said: r.speech } : { error: r.speech }; });
// Retry / Follow up: a new attempt linked to the earlier one, offered through the access level like a new TASK.
// followUpSpec checks the folder and network again against today's settings, so an attempt never inherits more
// access than the user grants now; a follow-up that asks for more is marked risky and always asked.
// opts: { note, network } from the Tasks tab (no note = a plain rerun).
function offerFollowUp(id, opts = {}) {
  const t = agents.get(id);
  if (store.get().access === 'look') return { error: 'Look only: Buddy never starts agents' };
  if (act.active() || listening) return { error: 'Buddy is busy, try again in a moment' };
  if (t && agents.list().some(x => x.parentId === id && ['queued', 'running'].includes(x.status))) return { error: 'a follow-up of this task is already running' };
  const s = store.get();
  const spec = followUpSpec(t, agents.chain(id), opts,
    { folder: s.agentFolder, network: s.agentNetwork, folderProblem: f => agentFolderProblem(f) });
  if (spec.error) { log(`agent ${id} ${opts.note || opts.review ? 'follow-up' : 'retry'} refused: ${spec.error}`); return { error: spec.error }; }
  if (spec.repick) { const b = taskBrain(spec.provider, spec.tier, s); Object.assign(spec, { model: b.model, effort: b.effort }); delete spec.repick; } // another provider: its own model for the tier
  log(`agent ${id} ${spec.origin} requested on ${spec.provider}${spec.risky ? ` (asked: ${spec.why})` : ''}`);
  taskQueue = [];
  const a = { ...spec, goal: `${spec.origin === 'followup' ? 'follow up on' : 'retry'} the agent task ${t.title}`, displayId: screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id };
  const verb = spec.origin === 'followup' ? 'Follow up on' : 'Retry';
  offerTask(a, `${verb} ${t.title}? Press Enter to start it.`, `${spec.origin === 'followup' ? 'Following up on' : 'Retrying'} ${t.title}.`);
  return {};
}
// From the panel only while Buddy is idle: a turn may still propose its own action. (The voice "follow up" runs
// inside its own turn, which proposes nothing else.)
const panelIdle = () => (mode === 'idle' ? null : { error: 'Buddy is busy, try again in a moment' });
ipcMain.handle('agents:retry', (_e, id) => panelIdle() || offerFollowUp(id));
// After a task was blocked because its folder is too big for an undo copy: rerun it without one, always asked.
ipcMain.handle('agents:run-without-undo', (_e, id) => panelIdle() || (agents.get(id)?.snapshot?.skipped ? offerFollowUp(id, { noUndo: true }) : { error: 'that task has its undo copy' }));
ipcMain.handle('agents:follow-up', (_e, req) => panelIdle() || offerFollowUp(String(req?.id || ''), { note: String(req?.note || ''), network: req?.network === true, provider: typeof req?.provider === 'string' ? req.provider : '' }));
// Send back with Buddy's review: a follow-up whose added scope is the review's gaps (offerReviewFollowUp).
ipcMain.handle('agents:followup', (_e, id) => {
  if (panelIdle()) return panelIdle();
  clearResultCard();
  return offerReviewFollowUp(String(id || ''));
});
ipcMain.handle('agents:pick-folder', async () => {
  const current = store.get().agentFolder;
  pickingFolder = true;
  let r;
  try { r = await dialog.showOpenDialog(panel, { title: "Choose the folder Buddy's agent may work in", defaultPath: current || app.getPath('documents'), properties: ['openDirectory'] }); }
  finally { pickingFolder = false; }
  if (r.canceled || !r.filePaths[0]) return { folder: current };
  const folder = r.filePaths[0], list = store.get().agentFolders;
  const error = validateAgentFolder(folder, folderRules())
    || (list.length >= MAX_AGENT_FOLDERS && !list.some(f => f.toLowerCase() === folder.toLowerCase()) ? `you can allow up to ${MAX_AGENT_FOLDERS} folders, remove one first` : null);
  if (error) { log(`agent folder refused: ${folder} (${error})`); return { folder: current, error }; }
  store.set({ agentFolders: [...list, folder], agentFolder: folder }); // added to the list and used for new tasks
  log(`agent folder: ${folder}`);
  reofferTask();
  return { folder };
});
// Switch new tasks to another folder from the list (checked again: the blocklist may have changed since).
ipcMain.handle('agents:use-folder', (_e, folder) => {
  const error = agentFolderProblem(folder);
  if (error) { log(`agent folder refused: ${folder} (${error})`); return { folder: store.get().agentFolder, error }; }
  store.set({ agentFolder: store.get().agentFolders.find(f => f.toLowerCase() === String(folder).toLowerCase()) });
  log(`agent folder: ${folder}`);
  reofferTask();
  return { folder: store.get().agentFolder };
});
// Removing a folder takes it away from later starts, retries included (startAgent checks the list), and
// onSettingsChange stops what is queued or running there (AgentManager.recheck) and drops an offer waiting for approval.
// Removing the folder in use leaves none chosen rather than moving new tasks somewhere the user didn't pick.
ipcMain.handle('agents:remove-folder', (_e, folder) => {
  const s = store.get(), key = String(folder || '').toLowerCase();
  const agentFolders = s.agentFolders.filter(f => f.toLowerCase() !== key);
  store.set({ agentFolders, agentFolder: s.agentFolder.toLowerCase() === key ? '' : s.agentFolder });
  log(`agent folder removed: ${folder}`);
  return { folder: store.get().agentFolder };
});

// ---------- vault memory ----------
// The Shared Agent Brain vault is Buddy's long-term memory (src/vault.js holds the rules). Buddy reads its
// profile and the shared Current Context into the Codex thread, "remember that ..." appends to the profile,
// and a session (turns less than SESSION_IDLE_MS apart) ends with one new handoff note.
const SESSION_IDLE_MS = Number(process.env.BUDDY_SESSION_IDLE_MS) || 30 * 60_000, QUIT_SUMMARY_MS = 7000, SUMMARY_MS = 60_000;
let vaultRoot = null, buddySession = null, sessionTimer = null;

function loadVault() {
  const s = store.get();
  vaultRoot = s.vaultMemory ? vault.resolveVault(s.vaultPath, { home: app.getPath('home') }) : null;
  const { profile, context } = vaultRoot ? vault.readMemory(vaultRoot) : {};
  const block = vaultRoot ? vault.memoryBlock(profile, context) : '';
  brain.setMemory(block);
  log(`vault: ${!s.vaultMemory ? 'off' : vaultRoot ? `${vaultRoot}, memory block ${block.length} chars` : `not found (${s.vaultPath || 'auto'})`}`);
  status.vault = vaultRoot || '';
  statusChanged();
}

function sessionStart() {
  if (!buddySession) buddySession = { start: new Date(), turns: 0, actions: 0, agents: 0, lessons: 0, exchanges: [] };
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => endSession('idle'), SESSION_IDLE_MS);
  return buddySession;
}
function sessionTurn(h) {
  const s = sessionStart();
  s.turns++;
  if (h) s.exchanges = [...s.exchanges, { user: h.user, assistant: h.assistant }].slice(-30);
}
function sessionCount(key) { sessionStart()[key]++; }
// The week's numbers from the event log, as one line.
function sessionExtraLines() {
  const line = eventLog ? weeklyRollup(eventLog.readRange(Date.now() - 14 * 86_400_000, Date.now())) : ''; // two weeks: the corrections rate compares with the last one
  return line ? [line] : [];
}

// One text-only Codex call summarises the session; a deterministic summary from counts if it fails.
async function endSession(why, budgetMs = SUMMARY_MS) {
  clearTimeout(sessionTimer);
  if (why !== 'idle' || !(mode !== 'idle' || listening || act.active())) commitLesson(why === 'quit' ? 'quit' : 'session'); // as it is
  if (why === 'idle' && buddySession && (mode !== 'idle' || listening || act.active())) { sessionTimer = setTimeout(() => endSession('idle'), 60_000); return; }
  const s = buddySession; buddySession = null;
  try {
    if (!s?.turns) return;
    if (!vaultRoot) return log(`vault: session (${why}) not written, vault memory is off or missing`);
    const counts = { turns: s.turns, actions: s.actions, agents: s.agents, lessons: s.lessons };
    let summary = null;
    try {
      const ask = brain.ask({ text: vault.summaryPrompt(s.exchanges, counts), images: [], onDelta: () => {} });
      ask.catch(() => {}); // a late failure after the budget ran out
      const r = await Promise.race([ask, sleep(budgetMs).then(() => { throw new Error(`no summary in ${budgetMs}ms`); })]);
      summary = vault.parseSummary(r.text);
      if (!summary) log('vault: summary reply was not usable JSON');
    } catch (err) { log(`vault: summary failed: ${err.message}`); brain.interrupt().catch(() => {}); }
    const end = new Date();
    const note = vault.sessionNote({ start: s.start, end, model: brain.model, ...(summary || vault.fallbackSummary(counts)), extraLines: [vault.countsLine(counts), ...sessionExtraLines()] });
    try { log(`vault write ${vault.writeSession(vaultRoot, note, s.start)} ok (${why}${summary ? '' : ', fallback summary'})`); track('vault', { kind: 'session', ok: true }); }
    catch (err) { log(`vault write ${vault.noteName(s.start, 'session')} failed: ${err.message}`); track('vault', { kind: 'session', ok: false }); }
  } finally { if (SELFTEST && why === 'idle') app.quit(); }
}

function rememberFact(fact) {
  if (!vaultRoot) return say(store.get().vaultMemory ? "I can't find your vault. Pick it in Settings." : 'Vault memory is off.');
  let r;
  try { r = vault.remember(vaultRoot, fact); } catch (err) { log(`vault remember failed: ${err.message}`); return say("I couldn't write that down."); }
  if (!r.ok) { log(`vault remember refused (${r.why})`); return say(r.why === 'secret' ? "I won't store that, it looks like a secret." : "I didn't catch what to remember."); }
  log(`vault remember ok (${r.fact.length} chars)`);
  track('feature', { name: 'vault-remember' }); track('vault', { kind: 'remember', ok: true });
  sessionStart();
  loadVault();
  say("Got it, I'll remember that.");
}

ipcMain.handle('vault:pick', async () => {
  pickingFolder = true;
  let r;
  try { r = await dialog.showOpenDialog(panel, { title: 'Choose your Shared Agent Brain vault', defaultPath: vaultRoot || app.getPath('documents'), properties: ['openDirectory'] }); }
  finally { pickingFolder = false; }
  if (r.canceled || !r.filePaths[0]) return {};
  const folder = r.filePaths[0];
  if (!fs.existsSync(path.join(folder, '00-Start Here'))) { log(`vault folder refused: ${folder}`); return { error: "it has no '00-Start Here' folder" }; }
  store.set({ vaultPath: folder });
  return {};
});
ipcMain.handle('vault:open-profile', async () => {
  if (!vaultRoot) return { error: 'no vault found' };
  try { const error = await shell.openPath(vault.ensureProfile(vaultRoot)); return error ? { error } : {}; }
  catch (err) { log(`vault profile failed: ${err.message}`); return { error: err.message }; }
});

// "What was I doing yesterday": Buddy's own session notes for those dates (read only) in a text-only turn.
async function recallTurn(said, q, turn) {
  track('feature', { name: 'recall' });
  if (!vaultRoot) return say(store.get().vaultMemory ? "I can't find your vault, so I have no notes to look at. Pick it in Settings." : "Vault memory is off, so I don't keep notes of what you did.");
  const notes = vault.sessionNotes(vaultRoot, q.fromDate, q.toDate);
  log(`recall ${q.fromDate}..${q.toDate}: ${notes.length} session note${notes.length === 1 ? '' : 's'}`);
  if (!notes.length) return say(`I don't have any notes from ${q.label}.`);
  await runTurn(recallText(said, q.label, notes), [], turn, 'recall', { said });
}

// ---------- reminders and timers ----------
// "remind me in 20 minutes to ..." is parsed locally (src/intents.js) and kept in reminders.json. Every
// REMINDER_TICK_MS due ones fire once: a Windows toast plus a spoken line (a caption in Focus mode), spoken once
// Buddy is free. Ones that came due while Buddy was closed fire at boot, marked missed.
const REMINDER_TICK_MS = 15_000;
const toasts = new Set(); // keeps each Notification alive until it closes
function remindersChanged() { broadcast('reminders', reminders.list()); }
function addReminder(r) {
  const saved = reminders.add(r);
  if (!saved) { log('reminder refused: the list is full'); return say('You already have fifty reminders. Cancel one first.'); }
  log(`reminder set for ${new Date(saved.at).toISOString()} (${saved.timer ? 'timer' : 'reminder'} ${saved.id})`);
  track('reminder', { phase: 'created' }); track('feature', { name: saved.timer ? 'timer' : 'reminder' });
  remindersChanged();
  say(reminderSpeech(saved));
}
function cancelReminder(id, by) {
  const r = id ? reminders.cancel(id) : reminders.cancelNext();
  if (r) { log(`reminder ${r.id} cancelled (${by})`); track('reminder', { phase: 'cancelled' }); remindersChanged(); }
  if (by === 'voice') say(r ? `Okay, cancelled ${r.timer ? 'the timer' : `the reminder to ${r.text}`}.` : "You don't have any reminders.");
  return r;
}
function fireReminders() {
  const due = reminders.take();
  for (const r of due) {
    const line = reminderLine(r, r.missed);
    log(`reminder fired${r.missed ? ' (missed earlier)' : ''}: ${r.id}`);
    track('reminder', { phase: r.missed ? 'missed' : 'fired' });
    if (Notification.isSupported()) {
      const n = new Notification({ title: r.timer ? 'Cursor Buddy · timer' : 'Cursor Buddy · reminder', body: line, icon: path.join(ROOT, 'assets', 'icon.png') });
      toasts.add(n);
      n.on('show', () => log(`reminder toast shown: ${r.id}`));
      n.on('failed', (_e, err) => { log(`reminder toast failed: ${err}`); toasts.delete(n); });
      n.on('close', () => toasts.delete(n));
      n.on('click', () => { toasts.delete(n); showPanel('home'); });
      n.show();
    }
    agentNews.push(line);
  }
  if (due.length) { remindersChanged(); flushAgentNews(); }
}
ipcMain.handle('reminders:list', () => reminders.list());
ipcMain.handle('reminders:cancel', (_e, id) => { cancelReminder(id, 'panel'); return reminders.list(); });

// ---------- insights and diagnostics ----------
// The panel's Insights tab charts the last 30 days of events. Export diagnostics zips buddy.log without
// transcripts (redactLog), the event files and settings.json (folder paths blanked), for a bug report.
const EVENTS_DAYS = 30;
ipcMain.handle('insights:get', () => { const now = Date.now(); return aggregate(eventLog ? eventLog.readRange(now - EVENTS_DAYS * 86_400_000, now) : [], now, learnedList()); });

function diagnosticsEntries() {
  const read = f => { try { return fs.readFileSync(f); } catch { return null; } };
  const entries = [{ name: 'buddy.log', data: redactLog(read(logFile)?.toString('utf8') || '') }];
  const s = store.get();
  entries.push({ name: 'settings.json', data: JSON.stringify({ ...s, agentFolder: s.agentFolder ? '(set)' : '', agentFolders: s.agentFolders.map(() => '(set)'), vaultPath: s.vaultPath ? '(set)' : '' }, null, 2) });
  let names = []; try { names = fs.readdirSync(eventLog.dir); } catch {}
  for (const n of names.filter(n => /^events-[\d-]+\.jsonl(\.1)?$/.test(n)).sort()) {
    const data = read(path.join(eventLog.dir, n));
    if (data) entries.push({ name: `events/${n}`, data });
  }
  return entries.filter(e => diagnosticsAllowed(e.name)); // never learned.json, learned-shots/ or history
}
ipcMain.handle('diagnostics:export', async () => {
  const name = `cursor-buddy-diagnostics-${localDate(Date.now()).replaceAll('-', '')}.zip`;
  pickingFolder = true;
  let r;
  try { r = await dialog.showSaveDialog(panel, { title: 'Export diagnostics (no transcripts)', defaultPath: path.join(app.getPath('downloads'), name), filters: [{ name: 'Zip', extensions: ['zip'] }] }); }
  finally { pickingFolder = false; }
  if (r.canceled || !r.filePath) return {};
  try {
    const entries = diagnosticsEntries();
    fs.writeFileSync(r.filePath, zip(entries));
    log(`diagnostics exported: ${entries.length} files`);
    track('feature', { name: 'export' });
    return { file: r.filePath };
  } catch (err) { log(`diagnostics export failed: ${err.message}`); return { error: err.message }; }
});

// ---------- codex supervisor ----------
// Restarts with backoff on crashes; waits for a recheck when Codex is missing or signed out.
let codexAttempt = 0, codexReadyAt = 0, codexRetryTimer = null;
function setCodex(state, detail = '') {
  status.codex = state; status.codexDetail = detail;
  if (state !== 'ready') log(`codex ${state}${detail ? `: ${detail}` : ''} (hotkey hint: ${hintFor(status, store.get())})`);
  statusChanged();
  if ((state === 'not-installed' || state === 'signed-out') && !SELFTEST && !SNAPSHOT && !onboardingShownForCodex) { onboardingShownForCodex = true; openOnboarding(); }
}
function startCodex() {
  clearTimeout(codexRetryTimer); codexRetryTimer = null;
  setCodex(codexAttempt ? 'restarting' : 'starting');
  brain.start().then(() => { codexReadyAt = Date.now(); status.models = brain.models; refreshBrains(); setCodex('ready', brain.model); maybeSelftest(); }, codexFailed);
}
function codexFailed(err) {
  if (codexReadyAt && Date.now() - codexReadyAt >= 60_000) codexAttempt = 0;
  codexReadyAt = 0;
  if (err.code === 'NOT_INSTALLED') { track('codex', { state: 'not-installed' }); return setCodex('not-installed', err.message); }
  if (err.code === 'NOT_SIGNED_IN') { track('codex', { state: 'signed-out' }); return setCodex('signed-out', err.message); }
  if (codexRetryTimer) return;
  const ms = backoffMs(codexAttempt++);
  log(`codex restart in ${ms}ms`);
  track('codex', { state: 'restarting', restart: true, attempt: codexAttempt, delayMs: ms, code: String(err.code || 'exit') });
  setCodex('restarting', err.message);
  codexRetryTimer = setTimeout(startCodex, ms);
}
function recheckCodex() {
  codexAttempt = 0;
  if (status.codex !== 'ready') startCodex();
  return { ...status };
}

// ---------- ipc for panel / onboarding ----------
ipcMain.handle('settings:get', () => store.get());
// Agent folders change only through agents:pick-folder / use-folder / remove-folder, which check the blocklist.
const PANEL_UNSETTABLE = ['agentFolder', 'agentFolders'];
ipcMain.handle('settings:set', (_e, patch) => store.set(Object.fromEntries(Object.entries(patch || {}).filter(([k]) => !PANEL_UNSETTABLE.includes(k)))));
ipcMain.handle('status:get', () => ({ ...status }));
ipcMain.handle('history:get', () => history.list());
ipcMain.handle('history:copy', async (_e, text) => { if (typeof text !== 'string') return false; await clipboard.writeText(text); return true; });
ipcMain.handle('history:clear', () => { history.clear(); broadcast('history', []); return []; });
ipcMain.handle('open-log', () => shell.openPath(logFile));
ipcMain.handle('codex:recheck', () => recheckCodex());
// Whether the optional Claude Code CLI is installed (Settings shows it next to the provider choice). Sign-in is the
// user's own `claude` login: Buddy never reads or stores it, so a missing sign-in shows on the task's card.
ipcMain.handle('claude:check', () => { try { findClaude(); return { found: true }; } catch (err) { return { found: false, error: err.message }; } });
// Settings' "Check" for the local model: asks only an address the rules allow (this PC, or the home network when
// that is on) which models it has. Nothing else is sent: no task text, no key.
ipcMain.handle('local-model:check', async () => {
  const s = store.get(), ep = validateLocalEndpoint(s.localModelUrl, { allowLan: !!s.localModelAllowLan });
  if (ep.error) return { ok: false, error: ep.error };
  return probeLocalModel(ep.url);
});
ipcMain.handle('codex:rate-limits', () => brain.rateLimits());
ipcMain.handle('voice:preview', () => new Promise(resolve => {
  const done = (_e, d) => { clearTimeout(timer); resolve(d); };
  const timer = setTimeout(() => { ipcMain.removeListener('preview-done', done); resolve({ error: 'timed out' }); }, 15_000);
  ipcMain.once('preview-done', done);
  toEngine('preview', { text: "Hi, I'm Buddy." });
}));
ipcMain.handle('onboarding:open', () => { openOnboarding(); });
ipcMain.on('onboarding:height', (_e, h) => { if (onboarding && !onboarding.isDestroyed() && h > 0) onboarding.setContentSize(560, Math.max(360, Math.min(Math.round(h), 760))); });
ipcMain.handle('onboarding:done', () => { store.set({ onboardingDone: true }); onboarding?.close(); });
ipcMain.handle('codex:login', () => {
  let exe = 'codex';
  try { exe = findCodex(); } catch {}
  return runInTerminal('Codex login', `""${exe}" login"`); // outer quotes are cmd /c's to strip, so the path keeps its own
});
let codexInstall = null;
ipcMain.handle('codex:install', () => {
  codexInstall ||= installCodex({ log, onProgress: p => { status.codexInstall = p; statusChanged(); } })
    .then(r => { track('codex', { state: 'installed' }); return { version: r.version }; },
      err => { log(`codex setup failed: ${err.message}`); return { error: err.message }; })
    .then(r => { codexInstall = null; delete status.codexInstall; recheckCodex(); return r; });
  return codexInstall;
});
ipcMain.handle('open-mic-settings', () => shell.openExternal('ms-settings:privacy-microphone'));
ipcMain.handle('app:quit', () => app.quit());

// Every setting applies live.
function onSettingsChange(keys, s) {
  const has = k => keys.includes(k);
  if (has('model')) brain.setModel(s.model);
  if (has('fast')) brain.setFast(s.fast);
  if (['model', 'fast', 'thinkModel', 'thinkDeeper', ...Object.values(TIER_SETTING)].some(has)) {
    refreshBrains();
    if (status.codex === 'ready') status.codexDetail = brain.model;
    statusChanged();
  }
  if (has('voice') || has('speed')) toEngine('settings', { voice: s.voice, speed: s.speed });
  if (has('micKeep')) toEngine('settings', { micKeep: s.micKeep });
  if (has('hotkey')) ptt.setCombo(s.hotkey);
  if (has('learning') && !s.learning && pendingLesson) { clearTimeout(pendingLesson.timer); pendingLesson = null; } // off: nothing is captured
  if (has('learnShots') && !s.learnShots) pruneShots(true);
  if (has('access')) {
    audit('level', { from: lastAccess, to: s.access, by: changeBy || 'panel' });
    lastAccess = s.access;
    if (s.access === 'look') {
      const busy = act.active();
      abortAct('look only', busy ? 'Okay, I stopped. Look only is on.' : '');
      pendingTasks = null; // Look only never starts agents: not the ones waiting for a folder, not the queued ones
      const cancelled = agents.cancelQueued(), running = agents.list().filter(t => t.status === 'running').length;
      if (cancelled.length || running) {
        log(`look only: ${cancelled.length} queued agent task${cancelled.length === 1 ? '' : 's'} cancelled, ${running} still running`);
        const parts = [cancelled.length && `${cancelled.length} queued cancelled`, running && `${running} agent${running === 1 ? '' : 's'} still running`].filter(Boolean);
        if (!busy) showHint(`Look only: ${parts.join(', ')}`, 3500);
      }
    }
  }
  if (has('mode')) {
    audit('mode', { from: lastMode, to: s.mode, by: changeBy || 'panel' });
    lastMode = s.mode;
    toEngine('settings', { mute: !modeFor(s.mode).voice });
    if (marksKept) afterSpeechMarks(); // out of Learner: kept drawings fade like any others
  }
  changeBy = null;
  if (has('captions') || has('alwaysShow') || has('access') || has('mode') || has('buddyStyle')) toOverlays('settings', overlaySettings(s));
  if (has('vaultMemory') || has('vaultPath')) loadVault();
  if (has('agentMaxRunning')) agents.setMaxRunning(s.agentMaxRunning);
  if (has('agentFolders') || has('vaultPath')) stopDisallowedAgents();
  if (has('launchAtLogin')) {
    const login = { path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: app.isPackaged ? [] : [ROOT] }; // portable exe runs from a temp copy
    app.setLoginItemSettings({ ...login, openAtLogin: s.launchAtLogin });
    log(`launch at login: ${app.getLoginItemSettings(login).openAtLogin}`);
  }
  log(`settings changed: ${keys.join(', ')}`);
  broadcast('settings', s);
  refreshTray();
}

// ---------- access level and mode ----------
let lastAccess = null, lastMode = null, changeBy = null; // changeBy: who made the next settings change (panel by default)
function setAccess(level, by) { if (LEVELS.includes(level)) { changeBy = by; store.set({ access: level }); changeBy = null; } }
function setBuddyMode(id, by) { if (MODE_IDS.includes(id)) { changeBy = by; store.set({ mode: id }); changeBy = null; } }

// "switch to ..." by voice. Lowering applies at once; raising to Autopilot is approved like an action.
function voiceLevel(level) {
  if (level === store.get().access) return say(`Already on ${LEVEL_NAMES[level]}.`);
  if (level !== 'auto') { setAccess(level, 'voice'); return say(`Okay, ${LEVEL_NAMES[level]}.`); }
  const a = { kind: 'level', to: 'auto', name: LEVEL_NAMES.auto, displayId: screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id };
  a.label = actionLabel(a);
  proposeAction(a);
  if (!act.active()) return;
  awaitApproval();
  say('Switch to Autopilot? I would act without asking. Press Enter to confirm.');
}

// ---------- tray ----------
let trayLevel = null, trayRunning = 0, updater = null, updateReady = '';
function refreshTray() {
  if (!tray) return;
  const settings = store.get(), keyLabel = HOTKEY_LABELS[settings.hotkey];
  const hint = hintFor(status, settings), allReady = !hint;
  if (trayLevel !== settings.access) { // the badge shows the access level
    trayLevel = settings.access;
    const img = nativeImage.createFromPath(path.join(ROOT, 'assets', `tray-${settings.access}.png`));
    tray.setImage(img.isEmpty() ? nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png')) : img);
  }
  const where = `${LEVEL_NAMES[settings.access]} · ${modeFor(settings.mode).name} mode`;
  tray.setToolTip(allReady ? `Cursor Buddy ${status.version}: hold ${keyLabel} and talk (${where})` : `Cursor Buddy ${status.version}: ${hint}`);
  trayRunning = agents ? agents.list().filter(t => t.status === 'running').length : 0;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Cursor Buddy · ${trayStatus(status, trayRunning)}`, enabled: false },
    ...(updateReady ? [{ label: `Restart to update to v${updateReady}`, click: () => updater.install() }] : []),
    { type: 'separator' },
    { label: 'Access level', submenu: LEVELS.map(l => ({ label: LEVEL_NAMES[l], type: 'radio', checked: settings.access === l, click: () => setAccess(l, 'tray') })) },
    { label: 'Mode', submenu: MODE_IDS.map(m => ({ label: MODES[m].name, type: 'radio', checked: settings.mode === m, click: () => setBuddyMode(m, 'tray') })) },
    { type: 'separator' },
    { label: 'Tasks…', click: () => showPanel('tasks') },
    { label: 'Insights…', click: () => showPanel('insights') },
    { label: 'Settings…', click: () => showPanel('settings') },
    { type: 'separator' },
    { label: 'Setup…', click: () => openOnboarding() },
    { label: 'Open log', click: () => shell.openPath(logFile) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

// ---------- self test ----------
let selftestStarted = false, selftestDone = false;
function selftestFailed(reason) {
  if (selftestDone) return;
  selftestDone = true;
  const out = path.join(OUT, 'selftest.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), ok: false, reason, status: { ...status } }, null, 2));
  log(`selftest FAILED (${reason}), written to ${out}`);
  app.exit(1);
}
async function maybeSelftest() {
  if (!SELFTEST || selftestStarted || !store) return;
  const allReady = status.stt === 'ready' && status.tts === 'ready' && status.codex === 'ready';
  if (!allReady && settled()) return selftestFailed(`codex ${status.codex}, stt ${status.stt}, tts ${status.tts}`);
  if (!allReady) return;
  selftestStarted = true;
  try { await runSelftest(); } catch (err) { selftestFailed(`selftest threw: ${err.message}`); }
}
async function runSelftest() {
  const result = { at: new Date().toISOString(), ok: true, status: { ...status } };
  const engineResult = new Promise(r => ipcMain.once('selftest-result', (_e, d) => r(d)));
  toEngine('selftest');
  result.voiceLoop = await engineResult;
  const t0 = Date.now();
  const screens = await captureScreens();
  result.captureMs = Date.now() - t0;
  result.screens = screens.map(s => ({ width: s.width, height: s.height, hasCursor: s.hasCursor, bytes: s.url.length }));
  const parser = new StreamParser(); const segs = []; const t1 = Date.now(); let firstChunkMs = null;
  // The answer is spoken like a real turn's, so the 'turn' event gets its first-audio time too; the turn
  // counts from where a key release would have been (STT time before the ask).
  const question = process.env.BUDDY_SELFTEST_Q || 'In one short sentence, what app is in front of me? Point at its title.';
  const turn = ++turnSeq, sttMs = result.voiceLoop?.sttMs || 0;
  beginTurnStat(turn, 'selftest', { start: t1 - sttMs, transcriptMs: sttMs, category: categorize(question) });
  const spoken = new Promise(res => { const done = (_e, d) => { if (d?.turn === turn) { ipcMain.removeListener('speech-done', done); res(); } }; ipcMain.on('speech-done', done); setTimeout(res, 30_000); });
  // Barge-in (SPEC §9.6): 300 ms into the answer's first audio, duck it the way a raw press does, then stop it the
  // way a confirmed press does; the engine logs how long the fade took.
  const barge = new Promise(res => {
    const onSeg = (_e, seg) => {
      if (seg?.turn !== turn || !seg.audio) return;
      ipcMain.removeListener('seg-start', onSeg);
      setTimeout(() => toEngine('duck'), 300);
      setTimeout(() => { toEngine('stop-speech'); holdMarks(); }, 360); // a confirmed press holds the marks, it no longer wipes them
    };
    const onLog = (_e, m) => { const f = /speech faded out in (\d+)ms/.exec(m); if (f) { ipcMain.removeListener('log', onLog); res({ fadeMs: +f[1] }); } };
    ipcMain.on('seg-start', onSeg); ipcMain.on('log', onLog);
    setTimeout(() => { ipcMain.removeListener('seg-start', onSeg); ipcMain.removeListener('log', onLog); res({ fadeMs: null }); }, 40_000);
  });
  const speak = s => toEngine('speak', { text: s.text, point: null, marks: [], turn });
  const asked = brain.ask({
    text: buildUserText(question, [], screens),
    images: screens.map(s => s.url),
    onDelta: d => { for (const s of parser.push(d)) { if (firstChunkMs == null) firstChunkMs = Date.now() - t1; segs.push(s); speak(s); } },
  });
  setImmediate(() => { try { sendSpace(screens, turn); } catch (err) { log(`space failed: ${err.message}`); } }); // as in runTurn
  const r = await asked;
  const tail = parser.end();
  if (firstChunkMs == null && tail.length) firstChunkMs = Date.now() - t1;
  segs.push(...tail); tail.forEach(speak);
  // Counted here: the selftest never goes through the turn's segment handler.
  Object.assign(turnStat, { firstTokenMs: r.firstDeltaMs, totalMs: r.totalMs, model: brain.model, ended: true,
    points: segs.filter(s => s.point).length, marks: segs.reduce((n, s) => n + (s.marks?.length || 0), 0) });
  const turnStatRef = turnStat;
  toEngine('speak-end', { turn });
  result.bargeIn = await Promise.race([barge, spoken.then(() => ({ fadeMs: null, why: 'speech ended before the stop' }))]);
  if (!(result.bargeIn.fadeMs <= 120)) { result.ok = false; result.reason = `barge-in fade ${result.bargeIn.fadeMs ?? 'missing'} (want <= 120 ms)`; }
  log(`selftest barge-in: ${result.bargeIn.fadeMs ?? '-'}ms fade`);
  result.marksOnPress = marksHeld ? 'held' : 'not held';
  settleHeld(); // the transcript of that press was a new question: the held marks clear now
  result.marksOnPress += marksHeld ? ', still held' : ', then cleared';
  log(`selftest marks on press: ${result.marksOnPress}`);
  if (turnStat === turnStatRef) flushTurnStat(); // speech-done normally did; either way read it back from disk
  result.turnEvent = eventLog.readRange(t1 - 1000, Date.now()).filter(e => e.type === 'turn').pop() || null;
  Object.assign(result, { model: brain.model, serviceTier: brain.serviceTier, firstTokenMs: r.firstDeltaMs, firstSpeakableMs: firstChunkMs, totalMs: r.totalMs, segments: segs.map(s => ({ ...s, mapped: s.point ? mapPoint(s.point, screens) : null, mappedMarks: s.marks.map(m => mapMark(m, screens)) })) });
  if (selftestDone) return;
  selftestDone = true;
  // Only with BUDDY_SESSION_IDLE_MS (the vault check) does a selftest count as a session that writes a note.
  if (process.env.BUDDY_SESSION_IDLE_MS) sessionTurn({ user: process.env.BUDDY_SELFTEST_Q || 'what app is in front of me', assistant: cleanSpeech(r.text || '') });
  const out = path.join(OUT, 'selftest.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  log(`selftest written to ${out}${result.ok ? '' : ` (FAILED: ${result.reason})`}`);
  if (!result.ok) return app.exit(1);
  if (process.env.BUDDY_SESSION_IDLE_MS) return log('selftest: waiting for the session to end'); // endSession quits
  app.quit();
}

// ---------- snapshot ----------
// --snapshot: boot without hotkey or overlays, render each window with real status to
// test-results/<name>.png (onboarding and each panel tab), then quit. BUDDY_SNAPSHOT_SET (JSON) goes through
// the panel's settings:set first, BUDDY_SNAPSHOT_PREVIEW=1 plays the voice preview and
// BUDDY_SNAPSHOT_THEME=light renders the light theme into <name>-light.png. BUDDY_SNAPSHOT_EVENTS=1 seeds
// sample events for the Insights tab, BUDDY_SNAPSHOT_EXPORT=<file.zip> writes the diagnostics zip there.
// panel-settings-end.png is the Settings tab scrolled to the bottom.
// BUDDY_SNAPSHOT_AGENTS=1 fills the task board with samples and adds panel-tasks-end.png (scrolled down).
// BUDDY_SNAPSHOT_REMINDERS=1 lists sample reminders on the Home tab.
const SNAPSHOT_LIGHT = process.env.BUDDY_SNAPSHOT_THEME === 'light';
const PANEL_TABS = ['home', 'tasks', 'insights', 'learned', 'settings'];
let panelPrepared = null;
async function snapshotPanel(tab) {
  panelPrepared ||= preparePanelSnapshot();
  await panelPrepared;
  const overflow = await panel.webContents.executeJavaScript(`showTab('${tab}'); [...document.querySelectorAll('body, #tab-${tab}, #tab-${tab} *')].filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'hidden' && getComputedStyle(e).textOverflow !== 'ellipsis').map(e => e.id || e.className || e.tagName)`);
  log(`snapshot panel ${tab}: horizontal overflow ${overflow.length ? overflow.join(', ') : 'none'}`);
  return panel;
}
const SNAPSHOTS = [['onboarding', async () => {
  const win = openOnboarding();
  await win.loaded;
  log(`snapshot onboarding codex step: ${await win.webContents.executeJavaScript("document.querySelector('#step-codex .glyph').className + ' | ' + document.getElementById('codex-detail').textContent")}`);
  return win;
}], ...PANEL_TABS.map(t => [`panel-${t}`, () => snapshotPanel(t)]),
  ['panel-learned-end', async () => { await snapshotPanel('learned'); await panel.webContents.executeJavaScript("document.getElementById('tab-learned').scrollTop = 1e6"); return panel; }],
  ['panel-settings-end', async () => { await snapshotPanel('settings'); await panel.webContents.executeJavaScript("document.getElementById('tab-settings').scrollTop = 1e6"); return panel; }],
  ...(process.env.BUDDY_SNAPSHOT_AGENTS ? [['panel-tasks-end', async () => { await snapshotPanel('tasks'); await panel.webContents.executeJavaScript("document.getElementById('tab-tasks').scrollTop = 1e6"); return panel; }]] : [])];
async function preparePanelSnapshot() {
  await panelLoaded;
  await refreshUsage().catch(() => {});
  showPanel();
  const set = process.env.BUDDY_SNAPSHOT_SET;
  if (set) log(`snapshot settings:set -> ${JSON.stringify(await panel.webContents.executeJavaScript(`window.buddy.invoke('settings:set', ${JSON.stringify(JSON.parse(set))})`))}`);
  if (process.env.BUDDY_SNAPSHOT_AGENTS) { // sample task list, to check its rendering
    const now = Date.now();
    const sample = [
      { id: 's1', title: 'rename trip photos', folder: 'D:\\Photos', status: 'done', startedAt: now - 64_000, endedAt: now - 41_000, last: '', summary: 'Renamed 214 photos with the date first and kept scripts/rename.ps1.', files: ['scripts\\rename.ps1', 'README.md'], filesChanged: 2 },
      { id: 's2', title: 'fix failing tests', folder: 'D:\\code\\app', status: 'running', startedAt: now - 19_000, endedAt: null, last: 'running npm test', summary: '', files: [], filesChanged: 0, tier: 'deep', model: 'gpt-6-astra' },
      { id: 's3', title: 'update the changelog', folder: 'D:\\code\\app', status: 'running', startedAt: now - 7_000, endedAt: null, last: 'edited 1 file', summary: '', files: ['CHANGELOG.md'], filesChanged: 1 },
      { id: 's4', title: 'clean up csv exports', folder: 'D:\\data', status: 'queued', startedAt: null, endedAt: null, last: 'queued', summary: '', files: [], filesChanged: 0, backend: 'claude', model: '' },
      { id: 's5', title: 'download the reports', folder: 'D:\\data', status: 'blocked', startedAt: now - 300_000, endedAt: now - 290_000, last: "Agents can't reach the internet.", blocker: "Agents can't reach the internet.", summary: '', files: [], filesChanged: 0, rootId: 's5', attempt: 1 },
      { id: 's8', title: 'tidy the csv names', folder: 'D:\\data', status: 'needs-you', startedAt: now - 200_000, endedAt: now - 150_000, last: 'Should dates go first or last in the names?', blocker: 'Should dates go first or last in the names?', summary: '', files: [], filesChanged: 0, rootId: 's8', attempt: 1 },
      { id: 's6', title: 'tidy the notes folder', folder: 'D:\\notes', status: 'cancelled', startedAt: now - 900_000, endedAt: now - 880_000, last: 'Buddy was closed', summary: '', files: [], filesChanged: 0 },
      { id: 's7', title: 'fix the sum bug', folder: 'D:\\code\\app', status: 'done', startedAt: now - 40_000, endedAt: now - 12_000, last: '', summary: 'sum.js subtracted; it adds now and the test passes.', files: ['sum.js'], filesChanged: 1, resolved: '',
        worktree: { repo: 'D:\\code\\app', worktree: 'C:\\wt\\app-s7', workdir: 'C:\\wt\\app-s7', branch: 'buddy/s7-mw4fwgzw', base: 'abc1234' } }, // in its own worktree, waiting for Merge or Discard
    ].map(t => ({ backend: 'codex', tier: 'standard', model: 'gpt-6.1-sol', ...t }));
    await panel.webContents.executeJavaScript(`setTasks(${JSON.stringify(sample)}); expandTask('s7');`);
  }
  if (process.env.BUDDY_SNAPSHOT_REMINDERS) { // sample reminders (in memory), to check the Reminders card
    const now = Date.now();
    reminders.add({ at: now + 20 * 60_000, text: 'call Sam about the venue' });
    reminders.add({ at: now + 10 * 60_000, text: 'timer', timer: true });
    reminders.add({ at: now + 26 * 3_600_000, text: 'pay the electricity bill' });
    remindersChanged();
  }
  if (process.env.BUDDY_SNAPSHOT_LESSON) { // sample lesson, to check the Lesson card
    const steps = ['Click the status filter', 'Choose Open', 'Check that only open orders show'];
    panel.webContents.send('lesson', { state: 'coaching', goal: 'show only open work orders', steps, step: 2, total: 3, title: steps[1], done: [true, false, false] });
  }
  if (process.env.BUDDY_SNAPSHOT_EXPORT) { fs.writeFileSync(process.env.BUDDY_SNAPSHOT_EXPORT, zip(diagnosticsEntries())); log('snapshot diagnostics zip written'); } // the export minus its save dialog
  if (process.env.BUDDY_SNAPSHOT_PREVIEW) log(`snapshot voice:preview -> ${JSON.stringify(await panel.webContents.executeJavaScript("window.buddy.invoke('voice:preview')"))}`);
  log(`snapshot panel lists ${await panel.webContents.executeJavaScript("`${document.getElementById('model').length} models, ${document.getElementById('voice').length} voices`")}`);
}
// Snapshots never chart real events: an empty temp events dir, or with BUDDY_SNAPSHOT_EVENTS=1 one seeded
// with sampleEvents.
function snapshotEventsDir() {
  if (!SNAPSHOT) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-snapshot-events-'));
  if (process.env.BUDDY_SNAPSHOT_EVENTS) {
    let at = 0;
    const seed = createEventLog(dir, { now: () => at });
    for (const e of sampleEvents(Date.now(), 28)) { at = e.at; seed.record(e.type, e.data); } // 4 weeks: the Learning card's line
  }
  log(`snapshot events dir: ${dir}`);
  return dir;
}
// Snapshots never show the real conversation: a temp dir holding the synthetic snapshotHistory.
function snapshotHistoryDir() {
  if (!SNAPSHOT) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-snapshot-history-'));
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify(snapshotHistory()));
  log(`snapshot history dir: ${dir}`);
  return dir;
}
let snapshotStarted = false;
const settled = () => ['ready', 'not-installed', 'signed-out', 'error'].includes(status.codex) && ['ready', 'error'].includes(status.stt) && ['ready', 'error'].includes(status.tts);
async function maybeSnapshot(force) {
  if (!SNAPSHOT || snapshotStarted || !store || (!force && !settled())) return;
  snapshotStarted = true;
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, open] of SNAPSHOTS) {
    try {
      const win = await open();
      await new Promise(r => setTimeout(r, 1500));
      const out = path.join(OUT, `${name}${SNAPSHOT_LIGHT ? '-light' : ''}.png`);
      fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG());
      log(`snapshot written: ${out}`);
    } catch (err) { log(`snapshot ${name} failed: ${err.message}`); }
  }
  app.quit();
}

// ---------- boot ----------
if (primary) app.whenReady().then(async () => {
  store = createStore(app.getPath('userData'), { log });
  history = createHistory(snapshotHistoryDir() || app.getPath('userData'), Infinity, { log });
  const settings = store.get();
  eventLog = createEventLog(snapshotEventsDir() || path.join(app.getPath('userData'), 'events'));
  lastAccess = settings.access; lastMode = settings.mode;
  log(`Cursor Buddy ${status.version}`);
  log(`access: ${settings.access}, mode: ${settings.mode}`);
  protocol.handle('app', req => {
    let file = '';
    try { file = path.normalize(path.join(ROOT, decodeURIComponent(new URL(req.url).pathname))); } catch {}
    if (!file.startsWith(ROOT + path.sep)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === 'media');

  brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, model: settings.model, serviceTier: settings.fast ? 'priority' : null, stateDir: path.join(app.getPath('userData'), 'codex-state'), log });
  brain.on('exit', codexFailed);
  loadVault();
  startCodex();
  if (!SNAPSHOT && !SELFTEST) updater = startUpdater({ app, log, onReady: v => { updateReady = v; log(`update ${v} downloaded, installs on quit`); refreshTray(); } });
  ptt = createHotkey(settings.hotkey, { onBegin: beginListening, onEnd: endListening, onCancel: () => { cancelled = true; endListening(); } });
  store.on('change', onSettingsChange);

  input = createInput({ log });
  // canRun: every start (and every recheck) asks whether the folder is still allowed. undo: in-place tasks are copied
  // first (src/snapshot.js); never in --snapshot renders.
  agents = new AgentManager({ log, keep: 50, maxRunning: settings.agentMaxRunning, file: SNAPSHOT ? null : path.join(app.getPath('userData'), 'agents.json'),
    canRun: t => agentFolderProblem(t.folder),
    undo: SNAPSHOT ? null : { take: t => snapshots.take(t.folder, path.join(undoRoot(), t.id)), settle: t => snapshots.settle(t.folder, t.snapshot.dir), drop: snap => snapshots.remove(snap.dir) } });
  agents.on('update', onAgentUpdate);
  agents.on('line', (t, line) => log(`agent ${t.id} | ${line.length > 400 ? `${line.slice(0, 400)}…` : line}`));
  if (!SNAPSHOT) pruneUndo(); // copies left by tasks that are gone
  reminders = createReminders(SNAPSHOT ? null : path.join(app.getPath('userData'), 'reminders.json'));
  learned = createLearned(SNAPSHOT ? null : path.join(app.getPath('userData'), 'learned.json'), { onChange: () => learnedChanged() });
  if (SNAPSHOT) for (const r of snapshotLearned()) learned.add(r); // never the user's
  if (!SELFTEST) pruneShots(); // at boot: old, extra and orphaned shots
  if (!SNAPSHOT && !SELFTEST) { setTimeout(fireReminders, 3000); setInterval(fireReminders, REMINDER_TICK_MS); } // the first tick fires what came due while Buddy was closed
  createEngine();
  if (SELFTEST) setTimeout(() => selftestFailed('timed out waiting for codex, stt and tts'), 180_000);
  if (SNAPSHOT) {
    if (SNAPSHOT_LIGHT) nativeTheme.themeSource = 'light';
    tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png')));
    refreshTray();
    createPanel();
    setTimeout(() => maybeSnapshot(true), 90_000);
  } else if (!SELFTEST) {
    createOverlays();
    screen.on('display-added', createOverlays);
    screen.on('display-removed', createOverlays);
    screen.on('display-metrics-changed', updateOverlayBounds);
    setInterval(trackCursor, 16);
    setInterval(raiseOverlays, 3000);
    tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png')));
    refreshTray();
    tray.on('click', togglePanel);
    createPanel();
    if (!settings.onboardingDone) { onboardingShownForCodex = true; openOnboarding(); }
    uIOhook.on('keydown', e => { ptt.keydown(e.keycode, e); disarmEnterOnTyping(e.keycode); });
    uIOhook.on('keyup', e => ptt.keyup(e.keycode));
    uIOhook.start();
    // Keyups over the lock screen or Ctrl+Alt+Del never reach the hook.
    for (const ev of ['lock-screen', 'unlock-screen', 'resume']) powerMonitor.on(ev, () => { if (ptt.listening) { cancelled = true; endListening(); } ptt.reset(); setInk(false); abortAct(ev); });
  }
  log('Cursor Buddy started');
}).catch(err => {
  log(`boot failed: ${err?.stack || err}`);
  if (!SELFTEST && !SNAPSHOT) dialog.showErrorBox('Cursor Buddy could not start', `${err?.message || err}\n\nDetails are in ${logFile}`);
  app.exit(1);
});

app.on('window-all-closed', e => e.preventDefault());
// A session with turns leaves its summary in the vault first (at most QUIT_SUMMARY_MS, then the fallback).
let sessionFlushed = false;
app.on('before-quit', e => {
  commitLesson('quit');
  if (!sessionFlushed && buddySession?.turns && vaultRoot) {
    e.preventDefault(); sessionFlushed = true;
    log('vault: writing the session summary before quitting');
    endSession('quit', QUIT_SUMMARY_MS).finally(() => app.quit());
    return;
  }
  quitting = true; stopWatch(); try { uIOhook.stop(); } catch {} brain?.stop(); endAct(); input?.stop(); agents?.cancelAll(); });
