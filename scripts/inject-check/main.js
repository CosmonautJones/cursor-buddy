// Real-input harness: a scratch target window under the REAL overlay (same window options as
// createOverlays), driven by the PowerShell input helper. Checks the tracer: with ink on, a held
// Ctrl+Alt plus a left-drag reaches the overlay as an ink stroke and NOT the app beneath, the
// foreground window stays put and uiohook still sees the hotkey; with ink off clicks go through; the
// stroke burns into a real capture as orange. Then computer use: src/input.js plus actionPoint (real
// dipToScreenPoint) click, double-click, right-click, type, press keys, scroll and drag widgets under the
// overlay, the Enter shortcut is swallowed only while registered, and a scripted act loop runs only
// after an injected Enter. Then the access-level guardrails with the same helper: typing into a password
// field is refused through UI Automation, an Autopilot loop runs with no Enter, a risky [CLICK!] still waits
// for Enter, Esc during an Autopilot loop stops it before the next step, and Look only runs nothing. Then the
// everyday helpers: an approved [DRAFT] pastes into the textarea and the clipboard comes back; a paste into the
// password field is refused.
// MOVES THE REAL MOUSE AND TYPES for about 25 seconds.
// Run: npx electron scripts/inject-check/main.js  -> test-results/inject-check.json (exit 0 when all true)
const { app, BrowserWindow, screen, ipcMain, desktopCapturer, nativeImage, globalShortcut, clipboard, ClipboardItem } = require('electron');
const path = require('node:path'), fs = require('node:fs');
const { uIOhook, UiohookKey } = require('uiohook-napi');
const { createHotkey } = require('../../src/hotkey');
const { pathLength, strokeToImage, inkThumbnail } = require('../../src/ink');
const { createInput, pasteText } = require('../../src/input');
const { actionPoint, actionLabel, createActLoop } = require('../../src/actions');
const { StreamParser } = require('../../src/prompt');
const { decide, riskOf, stepMatches, typeRefusal } = require('../../src/policy');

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
setTimeout(() => { result.error = 'timed out'; finish(2); }, 120_000);

// Keystrokes only ever go to the scratch target: if another window has the foreground (Windows can refuse to
// hand it over, and then clicks and keys would land in the user's own app), typing throws and the run stops.
const rawInput = createInput({ log: m => console.log(`[input] ${m}`) });
let targetHwnd = null;
async function mustBeTarget() {
  const fg = await rawInput.fg();
  if (targetHwnd == null || fg !== targetHwnd) throw new Error(`the scratch target is not the foreground window (${fg}), refusing to send keys`);
}
const input = { ...rawInput, type: async t => { await mustBeTarget(); return rawInput.type(t); }, keys: async v => { await mustBeTarget(); return rawInput.keys(v); }, stop: rawInput.stop };

app.whenReady().then(async () => {
  try {
    const t0 = Date.now();
    const helperUp = input.fg(); // starts the helper while the windows load
    const display = screen.getPrimaryDisplay(), B = display.bounds;
    const target = new BrowserWindow({ x: B.x + 160, y: B.y + 140, width: 960, height: 660, show: false, title: 'inject-check target' });
    target.setMenu(null);
    await target.loadFile(path.join(__dirname, 'target.html'));
    target.setAlwaysOnTop(true); // above the user's windows, so clicks meant for it can't land in their apps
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
    targetHwnd = Number(target.getNativeWindowHandle().readBigUInt64LE());
    result.info.targetIsForeground = fgBefore === targetHwnd;
    if (!result.info.targetIsForeground) throw new Error('the scratch target did not become the foreground window; stopped before sending any keys');
    target.setAlwaysOnTop(false); overlay.moveTop(); // foreground now; the overlay must stay above it, as over any app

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

  // ---------- access levels and guardrails (v0.4 Task 1) ----------
  // TYPE and paste go through the same guard as main's guardedType: UI Automation first, credential words as the fallback.
  const guardedType = async (a, goal) => {
    const focus = await input.focus(1000).catch(() => null);
    const why = typeRefusal(focus, { label: a.label, goal, text: a.text });
    if (why) throw Object.assign(new Error(`refused: ${why}`), { focus });
    return a.kind === 'paste' ? pasteText({ clipboard, ClipboardItem, keys: input.keys, text: a.text }) : input.type(a.text);
  };
  const pwImg = img(R.pw.x, R.pw.y);
  await run(at('click', R.pw)); await sleep(250);
  const pwFocus = await input.focus(1000).catch(err => ({ error: err.message }));
  result.info.passwordFocus = pwFocus;
  let pwRefusal = null;
  try { await guardedType({ kind: 'type', text: 'hunter2', label: "type 'hunter2'" }, 'log in for me'); } catch (err) { pwRefusal = err.message; }
  await sleep(200);
  result.info.passwordRefusal = pwRefusal;
  result.checks.passwordFieldIsPasswordViaUia = pwFocus.isPassword === true;
  result.checks.passwordTypeRefused = pwRefusal === 'refused: password field' && (await js('pw.value')) === '';
  await run(at('click', R.ta)); await sleep(200);
  const taFocus = await input.focus(1000).catch(err => ({ error: err.message }));
  result.info.textareaFocus = taFocus;
  result.checks.textareaIsNotPassword = taFocus.isPassword === false && /Edit|Document/.test(taFocus.controlType);

  // A scripted act loop under an access level, as main runs it: decide() per proposal; 'ask' waits for an
  // injected Enter (onAsk sees the state while waiting), 'run-shown' runs after 600 ms; Esc aborts for the
  // whole loop. escAfter: inject Esc right after that many executed steps.
  async function levelLoop({ level, goal, answers, escAfter = 0, onAsk = null }) {
    const loop = createActLoop({ maxSteps: 10 }), trace = [];
    let executed = 0, enters = 0, escaped = false;
    globalShortcut.register('Escape', () => { if (loop.dispatch('abort')) { escaped = true; trace.push('Esc: aborted'); } });
    for (const answer of answers) {
      if (escaped) break; // a blocked proposal ends only itself; Esc ends the loop
      const parser = new StreamParser(); parser.push(answer); parser.end();
      if (!parser.action) { loop.dispatch(parser.done != null ? 'finish' : 'noAction'); break; }
      const a = { ...parser.action, label: actionLabel(parser.action) };
      if (!loop.dispatch('propose', { action: a, goal })) break;
      const risk = riskOf(a, loop.goal);
      const decision = decide({ level, kind: a.kind, risky: risk.risky, planApproved: !!loop.plan, stepMatches: stepMatches(a.step, loop.plan, loop.lastStep) });
      trace.push(`${a.label}: ${decision}${risk.risky ? ` (${risk.why})` : ''}`);
      if (decision === 'block') { loop.dispatch('abort'); continue; }
      loop.dispatch('spoken');
      if (decision === 'ask') {
        const approved = new Promise(resolve => globalShortcut.register('Enter', () => { globalShortcut.unregister('Enter'); enters++; resolve(); }));
        await sleep(800);
        if (onAsk) await onAsk(a);
        await input.keys([0x0D]);
        await approved;
      } else await sleep(600);
      if (!loop.dispatch('approve')) break;
      if (a.kind === 'type' || a.kind === 'paste') await guardedType(loop.action, goal); else await run(loop.action);
      executed++;
      loop.dispatch('executed');
      if (escAfter === executed) await input.keys([0x1B]);
      await sleep(300);
      if (!loop.dispatch('settled')) break;
    }
    globalShortcut.unregisterAll();
    return { state: loop.state, trace, executed, enters };
  }
  const taAt = `${taImg.x},${taImg.y}`, btn = img(R.btn.x, R.btn.y);

  // Autopilot: CLICK -> TYPE -> DONE with no Enter at all.
  await js("ta.value = ''; document.activeElement.blur(); 0");
  const auto = await levelLoop({ level: 'auto', goal: 'type auto ok into the notes box', answers: [`[CLICK:${taAt}:notes box:screen1]`, '[TYPE:auto ok]', '[DONE:Typed it.]'] });
  result.info.autoLoop = { ...auto, value: await js('ta.value') };
  result.checks.autoLoopRunsWithoutEnter = auto.state === 'done' && auto.executed === 2 && auto.enters === 0 && (await js('ta.value')) === 'auto ok';

  // Autopilot, but the model flags the click as risky: it waits for Enter.
  const clicksBefore = await js('widgets.button');
  let duringWait = null;
  const risky = await levelLoop({ level: 'auto', goal: 'save the form', answers: [`[CLICK!:${btn.x},${btn.y}:Save:screen1]`, '[DONE:Saved.]'], onAsk: async () => { duringWait = await js('widgets.button'); } });
  result.info.riskyAuto = { ...risky, clicksBefore, duringWait, after: await js('widgets.button') };
  result.checks.riskyActionWaitsAtAuto = risky.trace[0]?.includes(': ask (flagged by the model)') && duringWait === clicksBefore && risky.enters === 1 && (await js('widgets.button')) === clicksBefore + 1;

  // Esc during an Autopilot loop: after the click, Esc stops it before the TYPE step.
  await js("ta.value = ''; document.activeElement.blur(); 0");
  const esc = await levelLoop({ level: 'auto', goal: 'type should not appear', answers: [`[CLICK:${taAt}:notes box:screen1]`, '[TYPE:should not appear]', '[DONE:x]'], escAfter: 1 });
  await sleep(200);
  result.info.escAuto = { ...esc, value: await js('ta.value') };
  result.checks.escAbortsAutoLoopBeforeNextStep = esc.state === 'aborted' && esc.executed === 1 && (await js('ta.value')) === '';

  // Look only: nothing executes, agent tasks included.
  const look0 = await js('({ button: widgets.button, ta: ta.value })');
  const look = await levelLoop({ level: 'look', goal: 'click save and type', answers: [`[CLICK:${btn.x},${btn.y}:Save:screen1]`, '[TYPE:nope]', '[TASK:clean up|delete temp files]'] });
  await sleep(300);
  const look1 = await js('({ button: widgets.button, ta: ta.value })');
  result.info.lookOnly = { ...look, before: look0, after: look1 };
  result.checks.lookOnlyExecutesNothing = look.executed === 0 && look.trace.length === 3 && look.trace.every(t => t.endsWith(': block')) && look1.button === look0.button && look1.ta === look0.ta;
  result.checks.guardrailShortcutsReleased = !globalShortcut.isRegistered('Enter') && !globalShortcut.isRegistered('Escape');

  // ---------- everyday helpers (v0.4 Task 6) ----------
  // Ask every action: a two-line [DRAFT] waits for Enter (nothing pasted yet), then pastes into the focused
  // textarea through the clipboard, which is restored afterwards.
  const draft = "Hi Dana,\nI'll be there at 3 [see you\\].";
  const want = "Hi Dana,\nI'll be there at 3 [see you].";
  await clipboard.writeText('user clipboard before');
  await js("ta.value = ''; 0");
  await run(at('click', R.ta)); await sleep(200);
  let pasteWait = null;
  const paste = await levelLoop({ level: 'ask', goal: "draft a reply saying I'll be there", answers: [`Here's a draft. [DRAFT:${draft}]`, '[DONE:Pasted.]'], onAsk: async () => { pasteWait = await js('ta.value'); } });
  await sleep(200);
  result.info.paste = { ...paste, duringWait: pasteWait, value: await js('ta.value'), clipboardAfter: await clipboard.readText() };
  result.checks.draftWaitsForEnter = paste.trace[0] === 'paste the draft (2 lines): ask' && pasteWait === '' && paste.enters === 1;
  result.checks.draftPastedIntoTextarea = (await js('ta.value')) === want;
  result.checks.clipboardRestoredAfterPaste = (await clipboard.readText()) === 'user clipboard before';

  // The same paste with the password field focused: refused before anything is written or pasted.
  await run(at('click', R.pw)); await sleep(250);
  let pwPaste = null;
  try { await guardedType({ kind: 'paste', text: 'hunter2', label: 'paste the draft (1 line)' }, 'draft a reply'); } catch (err) { pwPaste = err.message; }
  await sleep(300);
  result.info.passwordPaste = { refusal: pwPaste, value: await js('pw.value'), clipboard: await clipboard.readText() };
  result.checks.passwordPasteRefused = pwPaste === 'refused: password field' && (await js('pw.value')) === '' && (await clipboard.readText()) === 'user clipboard before';
}
