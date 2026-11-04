// Real-input harness: a scratch target window under the REAL overlay (same window options as
// createOverlays), driven by the PowerShell input helper. Checks the tracer: with ink on, a held
// Ctrl+Alt plus a left-drag reaches the overlay as an ink stroke and NOT the app beneath, the
// foreground window stays put and uiohook still sees the hotkey; with ink off clicks go through; the
// stroke burns into a real capture as orange. Then computer use: src/input.js plus actionPoint (real
// dipToScreenPoint) click, double-click, right-click, type, press keys, scroll and drag widgets under the
// overlay, the Enter shortcut is swallowed only while registered, and a scripted act loop runs only
// after an injected Enter. MOVES THE REAL MOUSE AND TYPES for about 15 seconds.
// Run: npx electron scripts/inject-check/main.js  -> test-results/inject-check.json (exit 0 when all true)
const { app, BrowserWindow, screen, ipcMain, desktopCapturer, nativeImage, globalShortcut } = require('electron');
const path = require('node:path'), fs = require('node:fs');
const { uIOhook, UiohookKey } = require('uiohook-napi');
const { createHotkey } = require('../../src/hotkey');
const { pathLength, strokeToImage, inkThumbnail } = require('../../src/ink');
const { createInput } = require('../../src/input');
const { actionPoint, actionLabel, createActLoop } = require('../../src/actions');
const { StreamParser } = require('../../src/prompt');

const ROOT = path.join(__dirname, '..', '..'), OUT = path.join(ROOT, 'test-results');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const result = { at: new Date().toISOString(), checks: {}, info: {} };
function finish(code) {
  fs.mkdirSync(OUT, { recursive: true });
  result.ok = Object.values(result.checks).length > 0 && Object.values(result.checks).every(v => v === true);
  fs.writeFileSync(path.join(OUT, 'inject-check.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  try { uIOhook.stop(); } catch {}
  globalShortcut.unregisterAll();
  input.stop();
  app.exit(code ?? (result.ok ? 0 : 1));
}
setTimeout(() => { result.error = 'timed out'; finish(2); }, 90_000);

const input = createInput({ log: m => console.log(`[input] ${m}`) });

app.whenReady().then(async () => {
  try {
    const t0 = Date.now();
    const helperUp = input.fg(); // starts the helper while the windows load
    const display = screen.getPrimaryDisplay(), B = display.bounds;
    const target = new BrowserWindow({ x: B.x + 160, y: B.y + 140, width: 960, height: 660, show: false, title: 'inject-check target' });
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

    await helperUp;
    const send = input.send;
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

    await computerUse({ target, overlay, display });
    finish();
  } catch (err) {
    result.error = err.stack || String(err);
    finish(1);
  }
});
app.on('window-all-closed', () => {});

// ---------- computer use (Task 3) ----------
async function computerUse({ target, overlay, display }) {
  const B = display.bounds, tb = target.getContentBounds();
  const js = code => target.webContents.executeJavaScript(code);
  // A screenshot the size captureScreens makes, so actionPoint does the real image px -> DIP -> physical math.
  const SW = 2048, SH = Math.round(B.height * 2048 / B.width);
  const screens = [{ display, width: SW, height: SH }];
  const dip2phys = p => screen.dipToScreenPoint(p);
  const img = (x, y) => ({ x: Math.round((tb.x - B.x + x) * SW / B.width), y: Math.round((tb.y - B.y + y) * SH / B.height) }); // content DIP -> image px
  const at = (kind, el, extra = {}) => { const i = img(el.x, el.y); return { kind, x: i.x, y: i.y, screen: 1, ...extra }; };
  const run = async a => {
    const p = actionPoint(a, screens, dip2phys);
    if (a.kind === 'click' || a.kind === 'doubleclick' || a.kind === 'rightclick') return input.click({ ...p.physical, button: a.kind === 'rightclick' ? 'right' : 'left', count: a.kind === 'doubleclick' ? 2 : 1 });
    if (a.kind === 'scroll') return input.scroll({ ...p.physical, delta: -a.notches * 120 });
    if (a.kind === 'drag') return input.drag({ x1: p.physical.x, y1: p.physical.y, x2: p.to.physical.x, y2: p.to.physical.y });
    if (a.kind === 'type') return input.type(a.text);
    if (a.kind === 'key') return input.keys(a.vks);
  };
  result.info.scaleFactor = display.scaleFactor;

  await overlay.webContents.executeJavaScript(`window.__ov = 0; for (const t of ['pointerdown','pointerup','pointermove','click','contextmenu','wheel']) addEventListener(t, () => window.__ov++, true); 0`);
  const R = await js('rects()');
  result.info.widgets = R;

  // Each action's effect.
  await run(at('click', R.btn)); await sleep(250);
  await run(at('doubleclick', R.dbl)); await sleep(250);
  await run(at('rightclick', R.ctx)); await sleep(250);
  const w = await js('({ ...widgets })');
  result.info.widgetCounts = w;
  result.checks.actClick = w.button === 1;
  result.checks.actDoubleClick = w.dblclick === 1;
  result.checks.actRightClick = w.contextmenu === 1;

  await run(at('click', R.ta)); await sleep(200);
  const t1 = Date.now();
  await run({ kind: 'type', text: 'Héllo {}[]' }); await sleep(250);
  result.info.typeMs = Date.now() - t1;
  const typed = await js('ta.value');
  result.info.typed = typed;
  result.checks.actTypeUnicode = typed === 'Héllo {}[]';
  await run({ kind: 'key', vks: [0x11, 0x41] }); await sleep(100); // Ctrl+A
  await run({ kind: 'type', text: 'replaced' }); await sleep(250);
  result.checks.actCtrlAReplaces = (await js('ta.value')) === 'replaced';

  await run(at('scroll', R.scroller, { notches: 2 })); await sleep(500);
  result.info.scrollTop = await js('scroller.scrollTop');
  result.checks.actScroll = result.info.scrollTop > 100;

  const from = img(R.drag.x, R.drag.y), to = img(R.drag.x + 300, R.drag.y);
  await run({ kind: 'drag', x1: from.x, y1: from.y, x2: to.x, y2: to.y, screen: 1 }); await sleep(250);
  const left = await js('drag.offsetLeft');
  result.info.dragMovedDip = left - 8;
  result.checks.actDrag = Math.abs(left - 8 - 300) <= 12;

  result.info.overlayEvents = await overlay.webContents.executeJavaScript('window.__ov');
  result.checks.overlayGotNoPointerEvents = result.info.overlayEvents === 0;

  // Enter is swallowed while registered (the act loop's approval key) and reaches the app after unregister.
  await run(at('click', R.ta)); await sleep(150);
  await js("ta.value = ''");
  let enterHits = 0;
  result.checks.enterRegistered = globalShortcut.register('Enter', () => enterHits++);
  await input.keys([0x0D]); await sleep(300);
  result.info.enterHits = enterHits;
  result.checks.enterSwallowedWhileRegistered = enterHits === 1 && (await js('ta.value')) === '';
  globalShortcut.unregister('Enter');
  await input.keys([0x0D]); await sleep(300);
  result.checks.enterReachesAppAfterUnregister = (await js('ta.value')) === '\n' && enterHits === 1;

  // Scripted act loop with a fake brain: CLICK the textarea -> TYPE -> DONE, each approved by an injected Enter.
  await js("ta.value = ''; document.activeElement.blur(); 0");
  const taImg = img(R.ta.x, R.ta.y);
  const answers = [`I'll click the notes box. [CLICK:${taImg.x},${taImg.y}:notes box:screen1]`, "Now I'll type it. [TYPE:loop ok]", 'All done. [DONE:Typed loop ok into the notes box.]'];
  const loop = createActLoop({ maxSteps: 10 });
  const trace = []; let executed = 0, earlyRun = false, summary = null;
  globalShortcut.register('Escape', () => loop.dispatch('abort'));
  for (const answer of answers) {
    const parser = new StreamParser();
    parser.push(answer); parser.end();
    if (!parser.action) { loop.dispatch(parser.done != null ? 'finish' : 'noAction'); summary = parser.done; break; }
    const a = { ...parser.action, label: actionLabel(parser.action) };
    loop.dispatch('propose', { action: a, goal: 'type loop ok into the notes box' });
    loop.dispatch('spoken');
    trace.push(`${loop.state}: ${a.label}`);
    const approved = new Promise(resolve => globalShortcut.register('Enter', () => { globalShortcut.unregister('Enter'); resolve(); }));
    await sleep(400); // waiting for approval: nothing may happen yet
    const [focused, value] = await js('[document.activeElement === ta, ta.value]');
    if (executed !== loop.steps.length || (a.kind === 'click' && focused) || value !== '') earlyRun = true;
    await input.keys([0x0D]); // the user presses Enter
    await approved;
    if (!loop.dispatch('approve')) break;
    await run(loop.action); executed++;
    loop.dispatch('executed', { result: 'done' });
    await sleep(300);
    loop.dispatch('settled');
  }
  globalShortcut.unregisterAll();
  result.info.loop = { trace, state: loop.state, steps: loop.steps, summary, value: await js('ta.value') };
  result.checks.actLoopEndsDone = loop.state === 'done' && loop.steps.length === 2 && summary === 'Typed loop ok into the notes box.';
  result.checks.actLoopTypedValue = (await js('ta.value')) === 'loop ok';
  result.checks.actLoopNothingBeforeEnter = !earlyRun;
  result.checks.shortcutsReleased = !globalShortcut.isRegistered('Enter') && !globalShortcut.isRegistered('Escape');
}
