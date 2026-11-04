// Real-input harness: a scratch target window under the REAL overlay (same window options as
// createOverlays), driven by the PowerShell input helper. Checks the tracer: with ink on, a held
// Ctrl+Alt plus a left-drag reaches the overlay as an ink stroke and NOT the app beneath, the
// foreground window stays put and uiohook still sees the hotkey; with ink off clicks go through; the
// stroke burns into a real capture as orange. MOVES THE REAL MOUSE for a few seconds.
// Run: npx electron scripts/inject-check/main.js  -> test-results/inject-check.json (exit 0 when all true)
const { app, BrowserWindow, screen, ipcMain, desktopCapturer, nativeImage } = require('electron');
const path = require('node:path'), fs = require('node:fs');
const { spawn } = require('node:child_process');
const { uIOhook, UiohookKey } = require('uiohook-napi');
const { createHotkey } = require('../../src/hotkey');
const { pathLength, strokeToImage, inkThumbnail } = require('../../src/ink');

const ROOT = path.join(__dirname, '..', '..'), OUT = path.join(ROOT, 'test-results');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const result = { at: new Date().toISOString(), checks: {}, info: {} };
function finish(code) {
  fs.mkdirSync(OUT, { recursive: true });
  result.ok = Object.values(result.checks).length > 0 && Object.values(result.checks).every(v => v === true);
  fs.writeFileSync(path.join(OUT, 'inject-check.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  try { uIOhook.stop(); } catch {}
  helper?.kill();
  app.exit(code ?? (result.ok ? 0 : 1));
}
setTimeout(() => { result.error = 'timed out'; finish(2); }, 45_000);

// Input helper: one JSON line in, one JSON line out, in order.
let helper = null;
function startHelper() {
  helper = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'src', 'input', 'helper.ps1')], { windowsHide: true });
  const waiting = []; let buf = '';
  helper.stdout.on('data', d => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) waiting.shift()?.(JSON.parse(line)); }
  });
  helper.stderr.on('data', d => console.error('[helper]', String(d).trim()));
  const send = cmd => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`helper timeout on ${cmd.op}`)), 5000);
    waiting.push(r => { clearTimeout(t); r.ok === false ? reject(new Error(r.error)) : resolve(r); });
    helper.stdin.write(JSON.stringify(cmd) + '\n');
  });
  return new Promise(resolve => waiting.push(resolve)).then(() => send);
}

app.whenReady().then(async () => {
  try {
    const t0 = Date.now();
    const sendP = startHelper();
    const display = screen.getPrimaryDisplay(), B = display.bounds;
    const target = new BrowserWindow({ x: B.x + 160, y: B.y + 140, width: 720, height: 420, show: false, title: 'inject-check target' });
    target.setMenu(null);
    await target.loadFile(path.join(__dirname, 'target.html'));
    target.show(); target.focus();

    // The overlay exactly as createOverlays makes it.
    const overlay = new BrowserWindow({
      x: B.x, y: B.y, width: B.width, height: B.height, transparent: true, frame: false, resizable: false, movable: false,
      focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
      webPreferences: { preload: path.join(ROOT, 'src', 'preload.js'), backgroundThrottling: false },
    });
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.setIgnoreMouseEvents(true);
    overlay.setContentProtection(true);
    const shown = new Promise(r => overlay.once('ready-to-show', () => { overlay.setBounds(B); overlay.showInactive(); r(); }));
    await overlay.loadFile(path.join(ROOT, 'src', 'overlay', 'overlay.html'));
    await shown;
    const setInk = on => { overlay.setIgnoreMouseEvents(!on); overlay.webContents.send('ink-mode', { on }); };
    const strokes = [];
    ipcMain.on('ink-stroke', (e, d) => { if (e.sender.id === overlay.webContents.id) strokes.push(d.points); });

    // uiohook plus the real push-to-talk state machine.
    const keyups = [], keydowns = [];
    let began = 0, ended = 0;
    const ptt = createHotkey('ctrl-alt', { onBegin: () => began++, onEnd: () => ended++ });
    uIOhook.on('keydown', e => { keydowns.push(e.keycode); ptt.keydown(e.keycode, e); });
    uIOhook.on('keyup', e => { keyups.push(e.keycode); ptt.keyup(e.keycode); });
    uIOhook.start();

    const send = await sendP;
    result.info.helperStartMs = Date.now() - t0;
    const phys = (x, y) => screen.dipToScreenPoint({ x, y });
    const tb = target.getContentBounds();
    const cx = tb.x + tb.width / 2, cy = tb.y + 200; // over the paragraph
    // Make the target the foreground window with a plain click on its heading, then start clean.
    const head = phys(tb.x + 60, tb.y + 40);
    await send({ op: 'click', x: head.x, y: head.y });
    await sleep(300);
    await target.webContents.executeJavaScript('reset()');
    const fgBefore = (await send({ op: 'fg' })).hwnd;
    const targetHwnd = Number(target.getNativeWindowHandle().readBigUInt64LE());
    result.info.targetIsForeground = fgBefore === targetHwnd;

    // Ink on, hold Ctrl+Alt, left-drag a circle over the paragraph text, release.
    setInk(true);
    await sleep(150);
    result.checks.crosshairWhileInk = (await overlay.webContents.executeJavaScript('document.body.style.cursor')) === 'crosshair';
    await send({ op: 'keys', keys: ['ctrl', 'alt'], down: true });
    await sleep(350);
    const circle = Array.from({ length: 41 }, (_, i) => { const a = (i / 40) * Math.PI * 2.05; return [cx + Math.cos(a) * 110, cy + Math.sin(a) * 45]; });
    let p = phys(...circle[0]);
    await send({ op: 'move', x: p.x, y: p.y }); await sleep(40);
    await send({ op: 'button', button: 'left', down: true });
    for (const pt of circle.slice(1)) { p = phys(...pt); await send({ op: 'move', x: p.x, y: p.y }); await sleep(12); }
    await send({ op: 'button', button: 'left', down: false });
    await sleep(150);
    await send({ op: 'keys', keys: ['ctrl', 'alt'], down: false });
    await sleep(400);
    const fgAfter = (await send({ op: 'fg' })).hwnd;
    const during = await target.webContents.executeJavaScript('({ ...counts, selection: getSelection().toString() })');
    result.info.during = during;
    result.info.strokePoints = strokes[0]?.length || 0;
    if (strokes[0]) {
      const xs = strokes[0].map(q => q[0]), ys = strokes[0].map(q => q[1]);
      result.info.strokeBoxDip = { got: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round), want: [cx - 110 - B.x, cy - 45 - B.y, cx + 110 - B.x, cy + 45 - B.y].map(Math.round) };
    }
    result.checks.overlaySentInkStroke = strokes.length === 1 && pathLength(strokes[0]) >= 6;
    result.checks.targetGotNoPointerdown = during.pointerdown === 0 && during.mousedown === 0;
    result.checks.targetHasNoSelection = during.selection === '';
    result.checks.foregroundUnchanged = fgBefore === fgAfter;
    result.checks.uiohookSawCtrlAltKeyups = keyups.includes(UiohookKey.Ctrl) && keyups.includes(UiohookKey.Alt);
    result.checks.hotkeyBeganAndEnded = began === 1 && ended === 1;

    // Ink off: clicks reach the app again.
    setInk(false);
    await sleep(150);
    await target.webContents.executeJavaScript('reset()');
    const mid = phys(cx, cy);
    await send({ op: 'click', x: mid.x, y: mid.y });
    await sleep(300);
    const after = await target.webContents.executeJavaScript('({ ...counts })');
    result.info.afterInkOff = after;
    result.checks.clickReachesTargetAfterInkOff = after.pointerdown >= 1 && after.click >= 1;

    // Capture path: the overlay is content-protected, so the raw capture has no ink; main burns it in.
    if (strokes[0]) {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 2048, height: 1152 } });
      const src = sources.find(s => String(s.display_id) === String(display.id)) || sources[0];
      const { width, height } = src.thumbnail.getSize();
      const local = [[cx - B.x + 110, cy - B.y]]; // the circle's rightmost point, overlay-local DIP
      const [[ix, iy]] = strokeToImage(local, B, { width, height });
      const rgbAt = (img, x, y) => { const bm = img.toBitmap(), w = img.getSize().width, i = (y * w + x) * 4; return [bm[i + 2], bm[i + 1], bm[i]]; };
      const orange = ([r, g, b]) => r > 200 && g > 70 && g < 160 && b < 90;
      result.info.raw = rgbAt(src.thumbnail, ix, iy);
      result.checks.rawCaptureHasNoInk = !orange(result.info.raw);
      const { image, ink } = inkThumbnail(src.thumbnail, strokes, B, nativeImage);
      const jpeg = image.toJPEG(72);
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, 'inject-check-shot.jpg'), jpeg);
      const back = nativeImage.createFromBuffer(jpeg), near = [];
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) if (orange(rgbAt(back, ix + dx, iy + dy))) near.push([dx, dy]);
      result.info.composited = rgbAt(back, ix, iy);
      result.info.orangeNearMappedSpot = near.length; // of 81 pixels within 4 px
      result.info.mapped = { ix, iy, width, height };
      result.info.ink = ink;
      result.checks.compositeIsOrangeNearMappedSpot = near.length >= 9;
    }
    finish();
  } catch (err) {
    result.error = err.stack || String(err);
    finish(1);
  }
});
app.on('window-all-closed', () => {});
