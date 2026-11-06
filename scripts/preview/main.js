// Renders sample annotations + a sketch over the synthetic screenshot -> test-results/marks-preview.png,
// numbered steps with pins, a spotlight and a sketch beside marks (marks-steps-preview.png), user ink next to Buddy's marks
// (ink-preview.png, plus ink-composite.png: what the model gets), the teach-mode step tracker above the captions (teach-preview.png), then the transient buddy hidden while idle (buddy-hidden-preview.png) and the captions bubble (captions-preview.png).
const { app, BrowserWindow, nativeImage } = require('electron');
const path = require('node:path'), fs = require('node:fs');
const { parseTag, StreamParser, numberSteps, buildUserText } = require('../../src/prompt');
const { inkThumbnail } = require('../../src/ink');
async function logOverlaps(win, name) {
  const { n, pairs } = await win.webContents.executeJavaScript(`(() => { const e = Object.entries(buddyLabelMap()), pairs = [];
    e.forEach(([a, r], i) => e.slice(i + 1).forEach(([b, q]) => { if (buddyLayout.overlapArea(r, q) > 0) pairs.push(a + '/' + b); }));
    return { n: buddyLayout.countOverlaps(buddyLabels()), pairs }; })()`);
  console.log(`${name} label overlaps: ${n}${pairs.length ? ` (${pairs.join(', ')})` : ''}`);
}
// Is anything piled on the pointed target (a 44 px square around it, the highlight ring)? The action pill and
// the caption must keep off it.
async function logPiles(win, name) {
  const { t, map, cap } = await win.webContents.executeJavaScript('({ t: buddyGhost.target(), map: buddyLabelMap(), cap: window.buddyCaptionRect || null })');
  if (!t) return console.log(`${name}: no target`);
  const ring = { x: t.x - 22, y: t.y - 22, w: 44, h: 44 };
  const hit = r => !!(r && r.x < ring.x + ring.w && ring.x < r.x + r.w && r.y < ring.y + ring.h && ring.y < r.y + r.h);
  console.log(`${name}: pill on target ${hit(map.ghost)}, caption on target ${hit(cap)}`);
}
// Two animation frames first: a hidden window's first capture can otherwise be a stale frame.
const settle = win => win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
async function capture(win, name) {
  await settle(win);
  const img = await win.webContents.capturePage();
  const out = path.join(__dirname, '..', '..', 'test-results', name);
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, img.toPNG());
  console.log('wrote', out);
}
// BUDDY_PREVIEW_SOFTWARE=1: software rendering, for machines where the GPU process gives out after many reloads.
if (process.env.BUDDY_PREVIEW_SOFTWARE) app.disableHardwareAcceleration();
// Each scene group runs in a fresh hidden window that is destroyed afterwards: one window reloaded a hundred
// times ended in "Render frame was disposed" and a hang after board-strip.
function fresh() {
  const win = new BrowserWindow({ width: 1000, height: 650, show: false, webPreferences: { preload: undefined, contextIsolation: false, backgroundThrottling: false } }); // like the overlay: no rAF throttling
  win.webContents.on('console-message', e => { if (e.level === 'error') console.log(`[overlay error] ${e.message}`); });
  return win;
}
app.on('window-all-closed', () => {}); // destroying a group's window must not end the run
app.whenReady().then(async () => {
  process.on('unhandledRejection', e => { console.log(`preview failed: ${e.stack}`); app.exit(1); });
  const all = [marksScenes, actionScenes, levelScenes, cardScenes, boardScenes, v05Scenes, buddyStates];
  const groups = { states: [buddyStates], cards: [cardScenes], levels: [levelScenes], v05: [v05Scenes], marks: [marksScenes], drawings: [] }[process.env.BUDDY_PREVIEW] || all;
  // The drawings group renders in its own offscreen window, alongside the other groups (keeps the run under 5 min).
  const drawings = !process.env.BUDDY_PREVIEW || process.env.BUDDY_PREVIEW === 'drawings' ? drawingScenes() : null;
  for (const group of groups) {
    const win = fresh();
    try { await group(win); } finally { win.destroy(); }
  }
  await drawings;
  console.log('preview done');
  app.exit(0);
});

// The busy grid of the page's background image, as main sends it for a real screenshot ('space').
const fixtureSpace = win => win.webContents.executeJavaScript(`(async () => {
  const img = new Image(); img.src = '../../test/fixtures/synthetic-screen.png'; await img.decode();
  const c = document.createElement('canvas'); c.width = innerWidth; c.height = innerHeight; const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, 1000, 650);
  fire('space', buddyLayout.busyGrid(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { cell: 16 })); return 0;
})()`);

async function marksScenes(win) {
  win.setContentSize(1280, 760); // room beside the fixture: the diagram card goes to quiet space, as on a real screen
  await win.loadFile(path.join(__dirname, 'preview.html'));
  await fixtureSpace(win);
  const tags = ['[CIRCLE:120,330,34:Work order:screen1]', '[ARROW:420,120,250,330:open this:screen1]', '[BOX:60,290,940,380:screen1]',
    '[HIGHLIGHT:60,420,600,450:screen1]', '[SKETCH:Work order flow|Open->In progress:assign|In progress->Done:verify|Open->Cancelled]'];
  const marks = tags.map(parseTag).map(m => (m.kind === 'sketch' ? { ...m, anchorX: 470, anchorY: 90 } : m)); // the sketch anchor is the cursor, as in main
  await win.webContents.executeJavaScript(`fire('cursor',{x:470,y:90}); fire('state',{mode:'speaking'}); fire('point',{x:150,y:300,label:'WO-1042'}); ${marks.map(m => `fire('mark', ${JSON.stringify(m)});`).join('')}`);
  await new Promise(r => setTimeout(r, 3500));
  await capture(win, 'marks-preview.png');
  await logOverlaps(win, 'marks-preview');
  win.setContentSize(1000, 650);

  // Numbered steps: four POINTs in one sentence (the buddy flies to the first, the rest become pins),
  // then a circle, a spotlight and a sketch beside the cursor, all parsed from a raw answer.
  await win.loadFile(path.join(__dirname, 'preview.html'));
  await fixtureSpace(win);
  const answer = 'These are the controls. [POINT:115,211:Filter:screen1][POINT:118,270:Order:screen1][POINT:295,270:Task:screen1][POINT:478,270:Status:screen1] '
    + 'Filter first, then read the columns. [CIRCLE:123,330,30:WO-1042:screen1] This order is open. [SPOTLIGHT:60,305,700,355:Open row:screen1] '
    + 'Focus on this row. [SKETCH:Flow|Open->In progress:assign|In progress->Done:verify] It moves like this.';
  const parser = new StreamParser();
  const segs = numberSteps([...parser.push(answer), ...parser.end()]);
  const fires = [`fire('cursor',{x:640,y:440}); fire('state',{mode:'speaking'});`];
  for (const s of segs) {
    if (s.point) fires.push(`fire('point', ${JSON.stringify(s.point)});`);
    for (const m of s.marks) fires.push(`fire('mark', ${JSON.stringify(m.kind === 'sketch' ? { ...m, anchorX: 640, anchorY: 440 } : m)});`);
  }
  await win.webContents.executeJavaScript(fires.join(''));
  await new Promise(r => setTimeout(r, 3500));
  await capture(win, 'marks-steps-preview.png');
  await logOverlaps(win, 'marks-steps-preview');

  // User ink (orange, drawn with real pointer events through tracer.js) next to Buddy's blue marks.
  await win.loadFile(path.join(__dirname, 'preview.html'));
  const ring = Array.from({ length: 41 }, (_, i) => { const a = -2.4 + i / 40 * Math.PI * 2.05; return [222 + Math.cos(a) * 175, 390 + Math.sin(a) * 30]; });
  const under = Array.from({ length: 21 }, (_, i) => [200 + i * 8, 470 + Math.sin(i) * 2]);
  const sent = await win.webContents.executeJavaScript(`(async () => {
    const sent = []; buddy.send = (c, d) => sent.push([c, d]);
    fire('cursor',{x:640,y:300}); fire('state',{mode:'listening'}); fire('ink-mode',{on:true});
    const pe = (type, [x, y]) => dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, pointerType: 'mouse' }));
    for (const s of ${JSON.stringify([ring, under])}) { pe('pointerdown', s[0]); s.slice(1).forEach(p => pe('pointermove', p)); pe('pointerup', s[s.length - 1]); }
    fire('ink-mode',{on:false}); fire('state',{mode:'speaking'});
    fire('mark', ${JSON.stringify(parseTag('[CIRCLE:122,330,32:Open order:screen1]'))});
    fire('mark', ${JSON.stringify(parseTag('[HIGHLIGHT:60,435,560,465:screen1]'))});
    fire('point', {x:300,y:390,label:'Replace bearing'});
    return { sent, cursor: document.body.style.cursor };
  })()`);
  await new Promise(r => setTimeout(r, 1500));
  await capture(win, 'ink-preview.png');
  console.log(`ink-preview strokes sent: ${sent.sent.filter(([c]) => c === 'ink-stroke').length}, cursor after ink off: '${sent.cursor}'`);
  const strokes = sent.sent.filter(([c]) => c === 'ink-stroke').map(([, d]) => d.points);
  const { image, ink } = inkThumbnail(nativeImage.createFromPath(path.join(__dirname, '..', '..', 'test', 'fixtures', 'synthetic-screen.png')), strokes, { x: 0, y: 0, width: 1000, height: 650 }, nativeImage);
  fs.writeFileSync(path.join(__dirname, '..', '..', 'test-results', 'ink-composite.png'), image.toPNG());
  console.log(buildUserText('what is this one about?', [], [{ width: 1000, height: 650, hasCursor: true, cursorX: 640, cursorY: 300, ink }]));

  // Teach mode: the step tracker pill above the captions bubble while Buddy coaches step 2 and points at the filter.
  await win.loadFile(path.join(__dirname, 'preview.html'));
  await fixtureSpace(win); // as main sends it each turn: captions keep off the page's text
  const steps = ['Click the status filter', 'Choose Open', 'Check that only open orders show'];
  await win.webContents.executeJavaScript(`fire('cursor',{x:330,y:200}); fire('state',{mode:'speaking'});
    fire('lesson', ${JSON.stringify({ state: 'coaching', goal: 'show only open work orders', steps, step: 2, total: 3, title: steps[1], done: [true, false, false] })});
    fire('caption',{role:'buddy',text:'Nice, the list is open. Now pick Open so only open work orders stay. Pro tip: you can type O to jump to it.'});
    fire('point',{x:115,y:211,label:'Status filter'});`);
  await new Promise(r => setTimeout(r, 3500));
  await capture(win, 'teach-preview.png');
  const [tracker, cap] = await win.webContents.executeJavaScript('[window.buddyTrackerRect, window.buddyCaptionRect]');
  const overlap = tracker && cap && tracker.x < cap.x + cap.w && cap.x < tracker.x + tracker.w && tracker.y < cap.y + cap.h && cap.y < tracker.y + tracker.h;
  console.log(`teach-preview tracker ${JSON.stringify(tracker)} caption ${JSON.stringify(cap)} overlap: ${!!overlap}`);

  // Transient buddy hidden while idle, then the captions bubble (buddy visible again while speaking).
  await win.loadFile(path.join(__dirname, 'preview.html'));
  await fixtureSpace(win); // as main sends it each turn: captions keep off the page's text
  await win.webContents.executeJavaScript(`fire('settings',{captions:true,alwaysShow:false}); fire('cursor',{x:360,y:260}); fire('state',{mode:'idle'});`);
  await new Promise(r => setTimeout(r, 600));
  await capture(win, 'buddy-hidden-preview.png');
  const said = ['To export, open the File menu in the top left corner and choose Export as PDF.',
    'Then pick a folder, give it a name, and hit Save. The progress bar shows at the bottom while it writes.'];
  await win.webContents.executeJavaScript(`fire('state',{mode:'speaking'}); fire('caption',{role:'user',text:'where do I export this?'}); ${said.map(t => `fire('caption',{role:'buddy',text:${JSON.stringify(t)},append:true});`).join('')}`);
  await new Promise(r => setTimeout(r, 1500));
  await capture(win, 'captions-preview.png');
}

async function actionScenes(win) {
  // Proposed actions (the buddy at the target, its highlight, the pill): click, drag, scroll and typing, each asked.
  const ghosts = [['click', { kind: 'click', label: 'click All statuses', text: 'All statuses', x: 115, y: 211, waits: true }],
    ['drag', { kind: 'drag', label: 'drag WO-1044 to Open', text: 'Move WO-1044 to Open', x: 122, y: 450, x2: 122, y2: 330, waits: true }],
    ['scroll', { kind: 'scroll', label: 'scroll down 3', text: 'Scroll down', x: 300, y: 400, notches: 3, waits: true }],
    ['type', { kind: 'type', label: "type 'Replace bearing'", text: "Type 'Replace bearing'", waits: true }]];
  for (const [name, g] of ghosts) {
    await win.loadFile(path.join(__dirname, 'preview.html'));
    await win.webContents.executeJavaScript(`fire('cursor',{x:640,y:300}); fire('state',{mode:'speaking', awaiting: true}); fire('action-pending', ${JSON.stringify(g)});`);
    await new Promise(r => setTimeout(r, 3000));
    await capture(win, `action-${name}-preview.png`);
    await logPiles(win, `action-${name}`);
  }

  // Edge cases: a risky click on Autopilot (danger ring, the pill clear of the buddy's face pill after it
  // settles), a click at the bottom-right corner (the pill keeps off the ring, the face pill flips left), a
  // long plan beside the right edge (steps wrap) and a long agent announcement there (… at a word boundary).
  const rectsHit = (a, b) => !!(a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);
  const edges = [
    ['action-risky-auto', `fire('settings',{access:'auto',mode:'dev',badge:'D'}); fire('cursor',{x:470,y:330}); fire('state',{mode:'idle'});
      fire('action-pending', ${JSON.stringify({ kind: 'click', label: 'click Send', text: 'Send', x: 520, y: 360, risky: true, waits: true })});`, 4000],
    ['action-edge', `fire('settings',{access:'ask',mode:'buddy',badge:'B'}); fire('cursor',{x:innerWidth-40,y:innerHeight-60}); fire('state',{mode:'idle'});
      fire('action-pending', {...${JSON.stringify({ kind: 'click', label: 'click Save and close all documents in this window', text: 'Save and close all documents in this window', waits: true })}, x: innerWidth - 15, y: innerHeight - 10});`, 2500],
    ['plan-edge', `fire('settings',{access:'plan',mode:'buddy',badge:'B'}); fire('cursor',{x:innerWidth-40,y:420}); fire('state',{mode:'speaking'});
      fire('plan-pending', ${JSON.stringify({ title: 'Rename every exported invoice PDF in the Downloads folder', steps: ['Open File Explorer and navigate to the Downloads folder where the invoices were saved', 'Sort the files by date modified', 'Rename each invoice using the client name from the first line of the PDF, then the invoice date'] })});`, 2500],
    ['caption-edge', `fire('settings',{access:'ask',mode:'dev',badge:'D',captions:true}); fire('cursor',{x:innerWidth-40,y:200}); fire('state',{mode:'speaking'});
      fire('caption',{role:'buddy',text:${JSON.stringify('Done with "fix failing tests" in D:\\code\\some-really-long-project-name\\packages\\frontend. Two tests were fixed and one was skipped because it needs a running database, so I left a note in the handoff about setting one up for the next run.')}});`, 1500],
  ];
  for (const [name, js, wait] of edges) {
    await win.loadFile(path.join(__dirname, 'preview.html'));
    await win.webContents.executeJavaScript(js);
    await new Promise(r => setTimeout(r, wait));
    await capture(win, `${name}-preview.png`);
    const labels = await win.webContents.executeJavaScript('buddyLabels()');
    console.log(`${name}: labels ${JSON.stringify(labels.map(r => [Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)]))} label overlaps ${labels.filter((a, i) => labels.some((b, j) => j > i && rectsHit(a, b))).length}`);
    await logPiles(win, name);
    // The pointer (tip + its body, mirrored near an edge) must lie inside the canvas.
    const ptr = await win.webContents.executeJavaScript('({ x: body.x, y: body.y, fx: flipX, fy: flipY, w: innerWidth, h: innerHeight })');
    const xs = [ptr.x, ptr.x + 19 * ptr.fx], ys = [ptr.y, ptr.y + 26 * ptr.fy];
    console.log(`${name}: pointer inside canvas ${Math.min(...xs) >= 0 && Math.max(...xs) <= ptr.w && Math.min(...ys) >= 0 && Math.max(...ys) <= ptr.h} (flip ${ptr.fx},${ptr.fy})`);
  }
}

async function levelScenes(win) {
  // Access levels: the buddy's ring and mode badge at each level (cropped around the buddy, side by side, the
  // matching tray icon under each), over the light fixture and a dark strip.
  const crops = [];
  const levels = [['look', 'buddy', 'B'], ['ask', 'learner', 'L'], ['plan', 'dev', 'D'], ['auto', 'focus', 'F']];
  for (const [access, mode, badge] of levels) {
    await win.loadFile(path.join(__dirname, 'preview.html'));
    await win.webContents.executeJavaScript(`document.body.style.background = 'linear-gradient(90deg, #fff 200px, #1e1e1e 200px)';
      fire('settings',{access:'${access}',mode:'${mode}',badge:'${badge}',motion:'full'}); fire('cursor',{x:178,y:82}); fire('state',{mode:'idle'});`);
    await new Promise(r => setTimeout(r, 900));
    await settle(win);
    crops.push((await win.webContents.capturePage({ x: 150, y: 40, width: 240, height: 110 })).toDataURL());
  }
  const trays = levels.map(([l]) => nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', `tray-${l}.png`)).toDataURL());
  await win.loadURL(`data:text/html,${encodeURIComponent(`<meta charset="utf-8"><body style="margin:0;background:#888;display:grid;grid-template-columns:repeat(4,240px);gap:4px;font:12px Segoe UI">
    ${crops.map((c, i) => `<div><img src="${c}" style="display:block"><div style="display:flex;gap:8px;align-items:center;padding:4px;background:#222;color:#eee"><img src="${trays[i]}" width="32"><img src="${trays[i]}" width="16">${levels[i][0]} · ${levels[i][1]}</div></div>`).join('')}</body>`)}`);
  await new Promise(r => setTimeout(r, 500));
  const lv = await win.webContents.capturePage({ x: 0, y: 0, width: 972, height: 156 });
  fs.writeFileSync(path.join(__dirname, '..', '..', 'test-results', 'levels-preview.png'), lv.toPNG());
  console.log('wrote levels-preview.png');
}

async function cardScenes(win) {
  // Ask once per task: the plan card waiting for its one approval, with Buddy's sentence in the captions.
  await win.loadFile(path.join(__dirname, 'preview.html'));
  const plan = parseTag('[PLAN:Show only open work orders|Open the All statuses filter|Choose Open|Check that only open orders show]');
  await fixtureSpace(win); // as main sends it with every turn's screenshot: the card and caption keep off the page's text
  await win.webContents.executeJavaScript(`fire('settings',{access:'plan',mode:'buddy',badge:'B'}); fire('cursor',{x:330,y:300}); fire('state',{mode:'speaking'});
    fire('caption',{role:'buddy',text:"Here's my plan: three steps to show only open orders."});
    fire('plan-pending', ${JSON.stringify({ title: plan.title, steps: plan.steps })});`);
  await new Promise(r => setTimeout(r, 2500));
  await capture(win, 'plan-preview.png');
  const [planRect, capRect] = await win.webContents.executeJavaScript('[window.buddyPlanRect, window.buddyCaptionRect]');
  const hit = planRect && capRect && planRect.x < capRect.x + capRect.w && capRect.x < planRect.x + planRect.w && planRect.y < capRect.y + capRect.h && capRect.y < planRect.y + planRect.h;
  const busy = await win.webContents.executeJavaScript(`[window.buddyPlanRect, window.buddyCaptionRect].map(r => r ? Math.round(buddyLayout.busyFraction(r, buddyInk.grid()) * 100) : null)`);
  console.log(`plan-preview plan ${JSON.stringify(planRect)} caption ${JSON.stringify(capRect)} overlap: ${!!hit}, over text: plan ${busy[0]}%, caption ${busy[1]}%`);

  // Everyday helpers: a draft waiting for Enter, then a clipboard result shown in Look only (mono, before -> after).
  await win.loadFile(path.join(__dirname, 'preview.html'));
  const draftTag = parseTag("[DRAFT:Hi Dana,\n\nThanks for organizing! I'll be there on Friday at 7 at Lucia's. Looking forward to it.\n\nBest,\nTravis]");
  await win.webContents.executeJavaScript(`fire('settings',{access:'ask',mode:'buddy',badge:'B'}); fire('cursor',{x:330,y:420}); fire('state',{mode:'speaking'});
    fire('caption',{role:'buddy',text:"Here's a draft."});
    fire('plan-pending', ${JSON.stringify({ title: 'Draft · 6 lines', lines: draftTag.text.split('\n'), foot: 'Enter Paste · Esc Cancel', tone: 'ask' })});`);
  await new Promise(r => setTimeout(r, 1500));
  await capture(win, 'helper-draft-preview.png');
  await win.loadFile(path.join(__dirname, 'preview.html'));
  const clipTag = parseTag('[CLIPBOARD:| Name | Qty |\n|---|---:|\n| foo | 1 |]');
  await win.webContents.executeJavaScript(`fire('settings',{access:'look',mode:'buddy',badge:'B'}); fire('cursor',{x:330,y:420}); fire('state',{mode:'idle'});
    fire('plan-pending', ${JSON.stringify({ title: 'Clipboard · 3 → 3 lines', lines: clipTag.text.split('\n'), foot: 'Look only · not copied', tone: 'look', mono: true })});`);
  await new Promise(r => setTimeout(r, 1500));
  await capture(win, 'helper-clipboard-preview.png');

  // An agent finished in its own worktree: the result card beside the buddy, as main's showResultCard sends it,
  // with the announcement in the captions.
  await win.loadFile(path.join(__dirname, 'preview.html'));
  await fixtureSpace(win);
  const result = { title: 'Done: Fix the failing sum test', lines: ['sum.js added instead of subtracting; it adds now and the test passes.', '1 file changed · branch buddy/a7-mw4fwgzw'], foot: 'Say "merge it" · "discard it" · "review the changes"', tone: 'tell' };
  await win.webContents.executeJavaScript(`fire('settings',{access:'ask',mode:'dev',badge:'D'}); fire('cursor',{x:330,y:300}); fire('state',{mode:'speaking'});
    fire('caption',{role:'buddy',text:'Done with "Fix the failing sum test".'});
    fire('plan-pending', ${JSON.stringify(result)});`);
  await new Promise(r => setTimeout(r, 1500));
  await capture(win, 'agent-result-preview.png');
  const resultBusy = await win.webContents.executeJavaScript('window.buddyPlanRect ? Math.round(buddyLayout.busyFraction(window.buddyPlanRect, buddyInk.grid()) * 100) : null');
  console.log(`agent-result card ${JSON.stringify(await win.webContents.executeJavaScript('window.buddyPlanRect'))}, over text: ${resultBusy}%`);
}

async function boardScenes(win) {
  // Agent strip by the buddy: two running and one done (any mode), Dev mode with only finished tasks, the
  // ASCII buddy, and a caption under it; cropped side by side over the light fixture and a dark strip.
  const strips = [
    ['running', { access: 'ask', mode: 'buddy', badge: 'B', boardVisible: false }, { running: 2, queued: 0, done: 1, failed: 0 }, 'cursor', ''],
    ['dev, all finished', { access: 'plan', mode: 'dev', badge: 'D', boardVisible: true }, { running: 0, queued: 0, done: 2, failed: 1 }, 'cursor', ''],
    ['queued, ascii', { access: 'auto', mode: 'dev', badge: 'D', boardVisible: true }, { running: 3, queued: 1, done: 0, failed: 0 }, 'ascii', ''],
    ['with caption', { access: 'ask', mode: 'dev', badge: 'D', boardVisible: true }, { running: 1, queued: 0, done: 1, failed: 0 }, 'cursor', 'Done with "fix tests". Two tests were fixed.'],
    ['hidden: buddy mode, none running', { access: 'ask', mode: 'buddy', badge: 'B', boardVisible: false }, { running: 0, queued: 0, done: 2, failed: 0 }, 'cursor', ''],
  ];
  const stripCrops = [];
  for (const [name, set, board, style, said] of strips) {
    for (const bg of ['#ffffff', '#1e1e1e']) {
      await win.loadFile(path.join(__dirname, 'preview.html'));
      await win.webContents.executeJavaScript(`document.body.style.background = '${bg}';
        fire('settings', ${JSON.stringify({ ...set, motion: 'full', buddyStyle: style })}); fire('cursor',{x:120,y:90});
        fire('state', ${JSON.stringify({ mode: said ? 'speaking' : 'idle', agents: board.running, board })});
        ${said ? `fire('caption',{role:'buddy',text:${JSON.stringify(said)}});` : ''}`);
      await new Promise(r => setTimeout(r, 900));
      await settle(win);
      const rect = await win.webContents.executeJavaScript('window.buddyBoardRect || null');
      await win.webContents.executeJavaScript('window.buddyBoardRect = null');
      console.log(`board-strip ${name} on ${bg}: ${rect ? `strip at ${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.w)}x${rect.h}` : 'no strip'}`);
      stripCrops.push((await win.webContents.capturePage({ x: 60, y: 30, width: 400, height: 150 })).toDataURL());
    }
  }
  win.setContentSize(1000, strips.length * 176);
  await win.loadURL(`data:text/html,${encodeURIComponent(`<meta charset="utf-8"><body style="margin:0;background:#888;font:12px Segoe UI;color:#eee">
    <div style="display:grid;grid-template-columns:repeat(2,400px);gap:4px">
    ${strips.map(([name], i) => `<div><img src="${stripCrops[i * 2]}" style="display:block"><div style="padding:2px 4px;background:#222">${name} · light</div></div><div><img src="${stripCrops[i * 2 + 1]}" style="display:block"><div style="padding:2px 4px;background:#222">${name} · dark</div></div>`).join('')}</div></body>`)}`);
  await new Promise(r => setTimeout(r, 500));
  const bs = await win.webContents.capturePage({ x: 0, y: 0, width: 804, height: strips.length * 176 });
  fs.writeFileSync(path.join(__dirname, '..', '..', 'test-results', 'board-strip-preview.png'), bs.toPNG());
  win.setContentSize(1000, 650);
  console.log('wrote board-strip-preview.png');
}

// v0.5 scenes: thinking deeper, step dots, captions phrase by phrase, the target highlight asked / on
// Autopilot, and a risky one.
async function v05Scenes(win) {
  const load = () => win.loadFile(path.join(__dirname, 'preview.html'));
  const wait = ms => new Promise(r => setTimeout(r, ms));

  // Thinking deeper: the bridge in the caption, the slow wide ring, '(◔_◔)…' and the 'thinking deeper' label.
  await load();
  await win.webContents.executeJavaScript(`fire('settings',{access:'ask',mode:'buddy',badge:'B',motion:'full'}); fire('cursor',{x:330,y:300}); fire('state',{mode:'speaking'});
    fire('caption',{role:'user',text:'why is this query so slow?'}); fire('caption',{role:'buddy',text:'Good question, let me look at that properly.'});
    setTimeout(() => fire('state',{mode:'deep'}), 300);`);
  await wait(1000);
  await capture(win, 'deep-state-preview.png');

  // Step dots under the face: Autopilot at step 3 of 5 (the click runs by itself: no keycaps), 14 steps (+n), ASCII.
  const dots = [
    ['auto 3/5', { access: 'auto', mode: 'buddy', badge: 'B', buddyStyle: 'cursor' }, { done: 2, total: 5 }],
    ['plan 4/14', { access: 'plan', mode: 'dev', badge: 'D', buddyStyle: 'cursor' }, { done: 3, total: 14 }],
    ['ascii 1/3', { access: 'auto', mode: 'buddy', badge: 'B', buddyStyle: 'ascii' }, { done: 0, total: 3 }],
  ];
  const crops = [];
  for (const [, set, st] of dots) {
    await load();
    await win.webContents.executeJavaScript(`fire('settings', ${JSON.stringify({ ...set, motion: 'full' })}); fire('cursor',{x:640,y:300}); fire('state',{mode:'thinking',acting:true});
      fire('steps', ${JSON.stringify(st)});
      fire('action-pending', ${JSON.stringify({ kind: 'click', label: 'click Open', text: 'Open', x: 470, y: 334, auto: true, waits: false })});`);
    await wait(2600); await settle(win);
    crops.push((await win.webContents.capturePage({ x: 380, y: 300, width: 360, height: 130 })).toDataURL());
  }
  await win.loadURL(`data:text/html,${encodeURIComponent(`<meta charset="utf-8"><body style="margin:0;background:#888;font:12px Segoe UI;color:#eee;display:grid;grid-template-columns:repeat(3,360px);gap:4px">
    ${dots.map(([n], i) => `<div><img src="${crops[i]}" style="display:block"><div style="padding:2px 4px 8px;background:#222">${n}</div></div>`).join('')}</body>`)}`);
  await wait(400);
  fs.writeFileSync(path.join(__dirname, '..', '..', 'test-results', 'step-dots-preview.png'), (await win.webContents.capturePage({ x: 0, y: 0, width: 1088, height: 162 })).toPNG());
  console.log('wrote step-dots-preview.png');

  // Captions phrase by phrase: the third phrase just arrived (full), the one before it dimmed, the first gone.
  await load();
  const phrases = ['To export, open the File menu up top.', 'Choose Export as PDF, then pick a folder for it.', 'Hit Save and it writes in the background.'];
  await win.webContents.executeJavaScript(`fire('settings',{access:'ask',mode:'buddy',badge:'B',motion:'full'}); fire('cursor',{x:360,y:260}); fire('state',{mode:'speaking'});
    fire('caption',{role:'user',text:'where do I export this?'});
    ${phrases.map((t, i) => `setTimeout(() => fire('caption',{role:'buddy',text:${JSON.stringify(t)},append:${i > 0}}), ${i * 400});`).join('')}`);
  await wait(1400);
  await capture(win, 'caption-phrases-preview.png');
  console.log(`caption-phrases rect ${JSON.stringify(await win.webContents.executeJavaScript('window.buddyCaptionRect'))}`);

  // The target highlight: asked (keycaps, the pill waits) and on Autopilot (no keycaps), with Buddy's phrase.
  const hl = [
    ['highlight-click-asked', { access: 'ask', mode: 'buddy', badge: 'B' }, { mode: 'speaking', awaiting: true }, { kind: 'click', label: 'click All statuses', text: 'All statuses', x: 115, y: 211, waits: true }, 'Want me to open the status filter?'],
    ['highlight-click-auto', { access: 'auto', mode: 'buddy', badge: 'B' }, { mode: 'speaking', acting: true }, { kind: 'click', label: 'click Open', text: 'Open', x: 470, y: 334, auto: true, waits: false }, 'Picking Open.'],
    ['highlight-risky', { access: 'auto', mode: 'buddy', badge: 'B' }, { mode: 'speaking', awaiting: true }, { kind: 'click', label: 'click Send', text: 'Send', x: 520, y: 430, risky: true, waits: true }, 'Ready to send it?'],
  ];
  for (const [name, set, st, a, said] of hl) {
    await load();
    await win.webContents.executeJavaScript(`fire('settings', ${JSON.stringify({ ...set, motion: 'full' })}); fire('cursor',{x:640,y:330}); fire('state', ${JSON.stringify(st)});
      fire('caption',{role:'buddy',text:${JSON.stringify(said)}}); fire('action-pending', ${JSON.stringify(a)});`);
    await wait(3000);
    await capture(win, `${name}-preview.png`);
    await logPiles(win, name);
  }
}

async function buddyStates(win) {
  // Every buddy state x {cursor, ascii} x {dark, light background}, cropped around the buddy into one grid.
  const STATES = [['idle', {}], ['listening', {}], ['thinking', {}], ['deep', {}], ['speaking', {}], ['pointing', {}], ['awaiting', { awaiting: true }],
    ['acting', { acting: true }], ['teaching', { teaching: true }], ['agents', { agents: 2 }], ['blocked', { blocked: true, hint: "I don't type into password fields" }]];
  const modeOf = { listening: 'listening', thinking: 'thinking', deep: 'deep', speaking: 'speaking', pointing: 'speaking', awaiting: 'speaking', acting: 'thinking' };
  const cols = [['cursor', '#1e1e1e'], ['cursor', '#ffffff'], ['ascii', '#1e1e1e'], ['ascii', '#ffffff']];
  const cells = [];
  for (const [state, extra] of STATES) {
    for (const [style, bg] of cols) {
      await win.loadFile(path.join(__dirname, 'preview.html'));
      await win.webContents.executeJavaScript(`document.body.style.background = '${bg}';
        fire('settings',{access:'ask',mode:'buddy',badge:'B',motion:'full',buddyStyle:'${style}'}); fire('cursor',{x:96,y:44});
        fire('state', ${JSON.stringify({ mode: modeOf[state] || 'idle', ...extra })});
        ${state === 'listening' ? "setInterval(() => fire('level', 0.3 + Math.random() * 0.6), 50);" : ''}
        ${state === 'pointing' ? "fire('point',{x:132,y:52});" : ''}`);
      await new Promise(r => setTimeout(r, state === 'pointing' ? 3000 : 1100));
      await settle(win);
      cells.push((await win.webContents.capturePage({ x: 40, y: 0, width: 400, height: 128 })).toDataURL());
    }
  }
  const tofu = await win.webContents.executeJavaScript(`(() => {
    // A glyph no font has renders like a private-use character; compare each face character's pixels with one.
    const c = document.createElement('canvas'); c.width = c.height = 40; const x = c.getContext('2d');
    const px = ch => { x.clearRect(0, 0, 40, 40); x.font = '28px ' + buddyTheme.mono; x.fillStyle = '#000'; x.fillText(ch, 4, 30); return x.getImageData(0, 0, 40, 40).data.join(); };
    const none = px('\uE000'), chars = [...new Set(buddyFaces.STATES.flatMap(s => [...buddyFaces.faceFor(s), ...buddyFaces.faceFor(s, { open: true })]))];
    return chars.filter(ch => !(ch >= '̀' && ch <= 'ͯ') &&px(ch) === none);
  })()`);
  console.log(`buddy-states tofu glyphs: ${tofu.length ? tofu.join(' ') : 'none'}`);
  win.setContentSize(80 + 4 * 402, 22 + STATES.length * 130);
  await win.loadURL(`data:text/html,${encodeURIComponent(`<meta charset="utf-8"><body style="margin:0;overflow:hidden;background:#777;font:12px Segoe UI;color:#fff">
    <div style="display:grid;grid-template-columns:80px repeat(4,400px);grid-template-rows:20px;grid-auto-rows:128px;gap:2px">
    <div></div>${cols.map(([s, b]) => `<div style="padding:3px">${s} on ${b}</div>`).join('')}
    ${STATES.map(([st], r) => `<div style="padding:6px">${st}</div>${cols.map((_, c) => `<img src="${cells[r * cols.length + c]}" style="display:block">`).join('')}`).join('')}</div></body>`)}`);
  await new Promise(r => setTimeout(r, 500));
  const grid = await win.webContents.capturePage({ x: 0, y: 0, width: 80 + 4 * 402, height: 22 + STATES.length * 130 });
  fs.writeFileSync(path.join(__dirname, '..', '..', 'test-results', 'buddy-states.png'), grid.toPNG());
  console.log('wrote buddy-states.png');
}

// The dark editor background (drawings-structure, the gallery's dark grid): line i (0-based) is 27 px tall at y 18 + 27 i;
// codeRect(i) / codeBlock(i, j) measure code in the page, so the scenes' tags point at real code.
const EDITOR_CODE = [
  "import { cache } from './cache.js';", "import { sleep, save } from './util.js';", '',
  'async function loadOrder(id) {', '  const res = await fetch("/api/orders/" + id);', '  if (!res.ok) {',
  '    for (let i = 0; i < 3; i++) {', '      await sleep(250 * 2 ** i);', '      if ((await fetch(url)).ok) break;', '    }', '  }',
  '  const order = await res.json();', '  cache.set(id, order);  // 5 min TTL', '  return order;', '}', '',
  'export function orderTotal(order) {', '  let total = 0;', '  for (const line of order.lines) {', '    total += line.qty * line.price;', '  }',
  '  return Math.round(total * 100) / 100;', '}', '',
  'export async function cancelOrder(id, reason) {', '  const order = await loadOrder(id);', '  if (order.status === "shipped") {',
  '    throw new Error("Already shipped");', '  }', '  order.status = "cancelled";', '  await save(order);', '  return order;', '}',
];

// v0.6 drawing engine (SPEC §10, Task 1): every existing mark kind in every tone over a light (email fixture),
// dark (code editor) and busy (gradient + text) background -> drawings-engine-{light,dark,busy}.png, a diagram card
// in quiet space (drawings-sketch-*.png), and the logs: label overlaps, subject-covered, legibility per mark, sketch
// busy overlap, staged first-visible times, the calm capture and buddyInk.draw p95. Runs in an offscreen window
// (rendered at 60 fps; a hidden window paints about once a second, which would blur every timing).
async function drawingScenes() {
  const log = path.join(__dirname, '..', '..', 'test-results', 'drawings-log.txt');
  fs.mkdirSync(path.dirname(log), { recursive: true }); fs.writeFileSync(log, '');
  // Parts run in parallel offscreen windows (one window for everything took over 5 min). BUDDY_PREVIEW_ONLY picks
  // parts (comma-separated): gallery-light, gallery-dark, gallery-busy, layouts, scenes, timing, learning, and the
  // superseded Task 1-2 sheets engine (drawings-engine-*, drawings-sketch-*) and primitives (drawings-prim*-*).
  const only = process.env.BUDDY_PREVIEW_ONLY;
  const jobs = only ? [only.split(',')] : [['gallery-light'], ['gallery-dark'], ['gallery-busy', 'layouts'], ['scenes', 'timing', 'learning']];
  await Promise.all(jobs.map(async parts => {
    const win = new BrowserWindow({ width: 1412, height: 840, useContentSize: true, show: false, webPreferences: { offscreen: true, contextIsolation: false, backgroundThrottling: false } });
    win.webContents.setFrameRate(parts.every(p => p.startsWith('gallery') || p === 'layouts') ? 15 : 60); // the sheets need no 60 fps (spares the CPU for the timed parts)
    win.webContents.on('console-message', e => { if (e.level === 'error') console.log(`[overlay error] ${e.message}`); });
    try { await drawingRuns(win, parts); } finally { win.destroy(); }
  }));
}
async function drawingRuns(win, parts) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const out = n => path.join(__dirname, '..', '..', 'test-results', n);
  const say = (...a) => { console.log(...a); fs.appendFileSync(out('drawings-log.txt'), `${a.join(' ')}\n`); }; // also on disk: a killed run keeps its log
  const BG = {
    light: 'document.body.style.background = \'#fff url(../../test/fixtures/email-screen.png) repeat-y 0 0/1412px 840px\';',
    dark: 'document.body.style.background = \'#1e1e1e\'; addText(\'dark\');',
    busy: 'document.body.style.background = \'conic-gradient(from 30deg at 30% 40%,#e11d48,#f59e0b,#10b981,#3b82f6,#a855f7,#e11d48)\'; addText(\'busy\');',
    editor: 'document.body.style.background = \'#1e1e1e\'; addEditor();', // a dark code editor: short lines, quiet space on the right
  };
  const TEXT = `window.addText = kind => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;padding:20px;white-space:pre;line-height:1.55;overflow:hidden;'
    + (kind === 'dark' ? 'color:#9cdcfe;font:15px Cascadia Mono,Consolas;opacity:.85' : 'font:600 14px Segoe UI;color:#fff;text-shadow:0 0 2px #000');
    let s = ''; for (let i = 0; i < 110; i++) s += kind === 'dark' ? '  const order' + i + ' = await fetchOrder(id, { status: "open", retries: ' + i + ' });  // line ' + i + '\\n'
      : 'Quarterly revenue by region and segment, currency ' + i + '    Total 12,4' + (i < 10 ? '0' : '') + i + '      Quarterly revenue by region and segment, currency ' + i + '\\n';
    d.textContent = s; d.id = 'bgtext'; document.body.insertBefore(d, document.getElementById('c')); };
    window.addEditor = () => { const d = document.createElement('div'); d.id = 'bgtext';
      d.style.cssText = 'position:fixed;left:0;top:0;width:1412px;height:840px;padding:18px 0 0;white-space:pre;font:15px/27px Cascadia Mono,Consolas,monospace;color:#9cdcfe;overflow:hidden';
      const KW = /^(import|from|async|function|const|let|if|for|of|await|return|export|throw|new|break)$/;
      const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      d.innerHTML = ${JSON.stringify(EDITOR_CODE)}.map((l, i) => '<div><span style="display:inline-block;width:52px;padding-right:20px;text-align:right;color:#6e7681">' + (i + 1) + '</span>'
        + esc(l).replace(/(\\/\\/.*$)|("[^"]*"|'[^']*')|(\\b\\d+\\b)|([A-Za-z_]\\w*)(?=\\()|([A-Za-z_]\\w*)/g, (m, c, s, n, f, w) => c ? '<span style="color:#6a9955">' + c + '</span>' : s ? '<span style="color:#ce9178">' + s + '</span>'
          : n ? '<span style="color:#b5cea8">' + n + '</span>' : f ? '<span style="color:' + (KW.test(f) ? '#c586c0' : '#dcdcaa') + '">' + f + '</span>' : KW.test(w) ? '<span style="color:#c586c0">' + w + '</span>' : w) + '</div>').join('');
      document.body.insertBefore(d, document.getElementById('c')); };
    window.codeRect = i => { const ln = document.getElementById('bgtext').children[i], r = document.createRange(); r.setStartAfter(ln.children[0]); r.setEnd(ln, ln.childNodes.length);
      const b = r.getBoundingClientRect(), text = r.toString(), cw = b.width / Math.max(1, text.length), lead = text.length - text.trimStart().length;
      return { x1: Math.round(b.left + lead * cw), y1: Math.round(b.top), x2: Math.round(b.right), y2: Math.round(b.bottom), cw }; };
    window.codeBlock = (i, j) => { const r = Array.from({ length: j - i + 1 }, (_, k) => codeRect(i + k));
      return { x1: Math.min(...r.map(q => q.x1)), y1: r[0].y1, x2: Math.max(...r.map(q => q.x2)), y2: r[r.length - 1].y2 }; };
    // A viewport onto the background at (ox, oy): the gallery's cells are small screens cut from the same pages.
    window.setView = (ox, oy) => { document.body.style.backgroundPosition = -ox + 'px ' + -oy + 'px'; const t = document.getElementById('bgtext'); if (t) t.style.transform = 'translate(' + -ox + 'px,' + -oy + 'px)'; };`;
  const js = code => win.webContents.executeJavaScript(code);
  const load = async (bg, w = 1412, h = 840) => {
    win.setContentSize(w, h);
    await win.loadFile(path.join(__dirname, 'preview.html'));
    await js(`${TEXT} ${BG[bg]} fire('settings',{motion:'full'});`); await wait(250); await settle(win);
  };
  const lum = (bmp, i) => (bmp[i + 2] * 54 + bmp[i + 1] * 183 + bmp[i] * 19) >> 8; // BGRA
  // Grid from the bare background, in page, with the same busyGrid the app uses; sent like main's 'space'.
  const sendSpace = async bare => js(`(async () => {
    const img = new Image(); img.src = ${JSON.stringify(bare.toDataURL())}; await img.decode();
    const c = document.createElement('canvas'); c.width = innerWidth; c.height = innerHeight; const x = c.getContext('2d'); x.drawImage(img, 0, 0, innerWidth, innerHeight);
    const grid = buddyLayout.busyGrid(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { cell: 16 });
    window.previewGrid = grid; fire('space', grid); return grid.bits.reduce((a, b) => a + b, 0) / grid.bits.length;
  })()`);
  // Core-pixel masks of the live marks (capture px): strokes at 60 % width (dashed like the mark), discs at 70 %, badges' ink ring,
  // the highlight's bar. reach: how far out the white casing goes from a core pixel.
  const coreMasks = scale => js(`(() => buddyInk.cores().map(m => {
    const c = new OffscreenCanvas(Math.round(innerWidth * ${scale}), Math.round(innerHeight * ${scale})), x = c.getContext('2d'); x.scale(${scale}, ${scale});
    x.strokeStyle = x.fillStyle = 'red'; x.lineCap = x.lineJoin = 'round'; x.setLineDash(m.dash || []);
    for (const l of m.lines) { x.lineWidth = l.w * 0.6; x.beginPath(); l.pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke(); }
    for (const d of m.discs) { x.beginPath(); x.arc(d.x, d.y, d.r * 0.7, 0, 7); x.fill(); }
    if (m.badge) { x.beginPath(); x.arc(m.badge.x, m.badge.y, m.badge.r * 0.8, 0, 7); x.arc(m.badge.x, m.badge.y, m.badge.r * 0.5, 0, 7, true); x.fill(); } // the ink ring, not the number
    if (m.fill) x.fillRect(m.fill.x + 2, m.fill.y + m.fill.h - 2.5, m.fill.w - 4, 2);
    const d = x.getImageData(0, 0, c.width, c.height).data, idx = [];
    for (let i = 3; i < d.length; i += 4) if (d[i] > 200) idx.push((i - 3) / 4);
    const reach = m.lines.length ? m.lines[0].w / 2 + m.casing / 2 + 1 : m.badge ? m.badge.r + 3 : m.discs.length ? m.discs[0].r + m.pinOutline + 1 : m.fill ? 4 : 0; // a highlight bar: its 2 px casing
    return { kind: m.kind, tone: m.tone, reach, idx };
  }))()`);
  // Legibility: a core pixel reads when it differs from the bare background by >= 60 in luminance, or when it sits
  // inside the white casing (a near-white pixel within the casing's reach, contrasting >= 60 with it).
  function legibility(a, withM, width, masks, scale) {
    const b = withM.toBitmap(), height = b.length / 4 / width, res = [];
    for (const m of masks) {
      let ok = 0;
      const R = Math.ceil(m.reach * scale);
      for (const p of m.idx) {
        const i = p * 4, lc = lum(b, i);
        if (Math.abs(lc - lum(a, i)) >= 60) { ok++; continue; }
        const px = p % width, py = Math.floor(p / width);
        search: for (let s = 1; s <= R; s++) for (let k = 0; k < 8; k++) {
          const qx = Math.round(px + Math.cos(k * Math.PI / 4) * s), qy = Math.round(py + Math.sin(k * Math.PI / 4) * s);
          if (qx < 0 || qy < 0 || qx >= width || qy >= height) continue;
          const ln = lum(b, (qy * width + qx) * 4);
          if (ln >= 230 && ln - lc >= 60) { ok++; break search; }
        }
      }
      res.push({ kind: m.kind, tone: m.tone, pct: m.idx.length ? Math.round(ok / m.idx.length * 100) : null });
    }
    return res;
  }
  const ctx = { win, js, load, sendSpace, say, out, wait, coreMasks, legibility };
  for (const part of parts) {
    if (part.startsWith('gallery-')) await galleryRuns(ctx, part.slice(8));
    if (part === 'layouts') await layoutGallery(ctx);
    if (part === 'scenes') await mockupScenes(ctx);
    if (part === 'primitives') await primitiveRuns(ctx);
    if (part === 'learning') await learningRuns(ctx);
  }
  if (parts.includes('engine')) await engineRuns();
  if (parts.includes('timing')) await timingRuns();
  async function engineRuns() {
  const subjectCovered = () => js(`(() => { const labels = Object.entries(buddyLabelMap()).filter(([k]) => k[0] === 'm').map(([, r]) => r), subj = buddyInk.obstacles();
    return labels.filter(r => subj.some(s => buddyLayout.overlapArea(r, s) > 0)).length; })()`);

  // The gallery: 5 tone columns x 9 kind rows (cells 282 x 186) at 1412 x 1674. A capture holds at most 4 marks
  // (the live cap) and one spotlight, so cells are rendered in batches and pasted into one composite.
  const GW = 1412, GH = 1674, CW = 282, CH = 186, TONES = [undefined, 'ok', 'no', 'warn', 'tip'];
  const kinds = [
    (cx, cy) => ({ kind: 'circle', x: cx - 20, y: cy + 8, r: 30, label: 'Reply' }),
    (cx, cy) => ({ kind: 'box', x1: cx - 90, y1: cy - 14, x2: cx + 40, y2: cy + 30, label: 'Inbox' }),
    (cx, cy) => ({ kind: 'underline', x1: cx - 100, y1: cy + 24, x2: cx + 50, y2: cy + 24, label: 'Total' }),
    (cx, cy) => ({ kind: 'arrow', x1: cx - 100, y1: cy + 50, x2: cx + 30, y2: cy - 20, label: 'Send' }),
    (cx, cy) => ({ kind: 'highlight', x1: cx - 110, y1: cy - 2, x2: cx + 80, y2: cy + 20 }),
    (cx, cy) => ({ kind: 'pin', x: cx - 40, y: cy + 20, label: 'Here' }),
    (cx, cy) => ({ kind: 'pin', x: cx - 50, y: cy + 20, step: 2, label: 'Then' }),
    (cx, cy) => ({ kind: 'circle', x: cx - 30, y: cy + 20, r: 26, step: 1, label: 'First' }),
    (cx, cy) => ({ kind: 'spotlight', x1: cx - 110, y1: cy - 4, x2: cx + 10, y2: cy + 30, label: 'Focus' }),
  ];
  const cells = [];
  for (let k = 0; k < kinds.length; k++) for (let t = 0; t < TONES.length; t++) cells.push({ k, t, x: t * CW, y: k * CH });
  const batches = [];
  for (let i = 0; i < 40; i += 4) batches.push(cells.slice(i, i + 4));
  for (const c of cells.slice(40)) batches.push([c]);
  for (const bg of ['light', 'dark', 'busy']) {
    await load(bg, GW, GH);
    const scale = await js('devicePixelRatio'); // only once a page is loaded: executeJavaScript on a blank window never returns
    const bare = await win.webContents.capturePage();
    const busyShare = await sendSpace(bare);
    const size = bare.getSize(), bareBmp = bare.toBitmap(), base = Buffer.from(bareBmp);
    let overlaps = 0, covered = 0;
    const leg = [];
    const paste = (src, r) => { // copy one cell of a capture into the composite
      const sx = Math.round(r.x * scale), sy = Math.round(r.y * scale), ex = Math.min(size.width, Math.round((r.x + CW) * scale)), ey = Math.min(size.height, Math.round((r.y + CH) * scale));
      for (let y = sy; y < ey; y++) src.copy(base, (y * size.width + sx) * 4, (y * size.width + sx) * 4, (y * size.width + ex) * 4);
    };
    for (const batch of batches) {
      const ms = batch.map((c, i) => ({ ...kinds[c.k](c.x + CW / 2, c.y + CH / 2), ...(TONES[c.t] && { tone: TONES[c.t] }), seg: 1, order: i, segMs: 0 }));
      await js(`fire('marks-clear'); ${ms.map(m => `fire('mark', ${JSON.stringify(m)});`).join('')}`);
      const spot = ms[0].kind === 'spotlight';
      await wait(spot ? 450 : 1300); await settle(win); // every mark drawn and pulsed (stagger <= 360 + draw <= 430 + pulse 450)
      overlaps += await js('buddyLayout.countOverlaps(buddyLabels())');
      covered += await subjectCovered();
      const img = await win.webContents.capturePage();
      if (!spot) leg.push(...legibility(bareBmp, img, size.width, await coreMasks(scale), scale));
      const src = img.toBitmap();
      for (const c of batch) paste(src, c);
      await js(`fire('marks-clear')`); await wait(380);
    }
    fs.writeFileSync(out(`drawings-engine-${bg}.png`), nativeImage.createFromBitmap(base, size).toPNG());
    say('wrote', out(`drawings-engine-${bg}.png`));
    const strokes = leg.filter(r => r.kind !== 'highlight'), hl = leg.filter(r => r.kind === 'highlight');
    const worst = strokes.reduce((a, r) => (r.pct != null && r.pct < a.pct ? r : a), { pct: 101 });
    const low = strokes.filter(r => r.pct != null && r.pct < 90);
    say(`drawings-engine-${bg}: busy cells ${Math.round(busyShare * 100)}%, label overlaps ${overlaps}, subject-covered ${covered}, legibility of strokes/pins/badges: min ${worst.pct}% (${worst.kind} ${worst.tone}) over ${strokes.length} marks, < 90 %: ${low.length ? low.map(r => `${r.kind}/${r.tone} ${r.pct}%`).join(', ') : 'none'}; highlight bars ${hl.map(r => `${r.tone} ${r.pct}%`).join(', ')}`);

    // A diagram card with two marks, placed in quiet space with the cursor as anchor.
    await load(bg);
    const bareCard = await win.webContents.capturePage();
    await sendSpace(bareCard);
    const sketch = parseTag('[SKETCH:Work order flow|Open->In progress:assign|In progress->Done:verify|Open->Cancelled]');
    await js(`fire('cursor',{x:640,y:300}); fire('state',{mode:'speaking'});
      fire('mark', ${JSON.stringify({ kind: 'circle', x: 118, y: 77, r: 30, label: 'Inbox', seg: 1, order: 0, segMs: 2000 })});
      fire('mark', ${JSON.stringify({ kind: 'box', x1: 246, y1: 10, x2: 576, y2: 90, label: 'Message', tone: 'ok', seg: 1, order: 1, segMs: 2000 })});
      fire('mark', ${JSON.stringify({ ...sketch, anchorX: 640, anchorY: 300, seg: 1, order: 2, segMs: 2000 })});`);
    await wait(1100);
    await capture(win, `drawings-sketch-${bg}-mid.png`);
    await wait(2500);
    await capture(win, `drawings-sketch-${bg}.png`);
    const sk = await js(`(() => { const s = buddyInk.marks().find(m => m.kind === 'sketch'), r = { x: s.card.x, y: s.card.y, w: s.card.W, h: s.card.H };
      return { r, quiet: s.card.quiet, busy: buddyLayout.busyFraction(r, window.previewGrid), overlaps: buddyLayout.countOverlaps([...buddyLabels(), r]) }; })()`);
    say(`drawings-sketch-${bg}: card ${Math.round(sk.r.w)}x${Math.round(sk.r.h)} at ${Math.round(sk.r.x)},${Math.round(sk.r.y)}, in quiet space ${sk.quiet}, busy overlap ${(sk.busy * 100).toFixed(1)}%, label/card overlaps ${sk.overlaps}, subject-covered ${await subjectCovered()}`);
  }

  }
  async function timingRuns() {
  // Staged reveal: one segment of 3 marks with segMs 3000 -> 0 / 600 / 1200 ms.
  await load('light');
  const seg3 = [{ kind: 'circle', x: 643, y: 321, r: 28, label: 'Reply' }, { kind: 'box', x1: 900, y1: 400, x2: 1300, y2: 470, label: 'Answer' }, { kind: 'circle', x: 649, y: 539, r: 30, label: 'Send' }];
  await js(`${seg3.map((m, i) => `fire('mark', ${JSON.stringify({ ...m, seg: 1, order: i, segMs: 3000 })});`).join('')}`);
  await wait(700);
  await capture(win, 'drawings-reveal-mid.png');
  await wait(1700);
  const times = await js('buddyInk.marks().map(m => ({ planned: Math.round(m.start - m.arrive), drawn: Math.round(m.shownAt - m.arrive) }))');
  const fps = await js('new Promise(r => { let n = 0; const t = performance.now(); (function f() { if (++n === 30) return r(Math.round(29000 / (performance.now() - t))); requestAnimationFrame(f); })(); })');
  say(`drawings first-visible (segMs 3000): planned ${times.map(t => t.planned).join('/')} ms, first drawn ${times.map(t => t.drawn).join('/')} ms (window ~${fps} fps)`);

  // Focus follows speech: the first segment's marks recede to 55 % under the second's, then marks-settle (speech
  // done) brings them back; a 5th live mark fades the oldest out.
  await load('light');
  const two = (seg, ms) => ms.map((m, i) => `fire('mark', ${JSON.stringify({ ...m, seg, order: i, segMs: 1200 })});`).join('');
  await js(`${two(1, [{ kind: 'circle', x: 643, y: 321, r: 28, label: 'Reply' }, { kind: 'circle', x: 730, y: 321, r: 30, label: 'Reply all', tone: 'no' }])}
    setTimeout(() => { ${two(2, [{ kind: 'box', x1: 615, y1: 355, x2: 1375, y2: 505, label: 'Your answer' }, { kind: 'arrow', x1: 520, y1: 470, x2: 640, y2: 530, label: 'Send', tone: 'ok' }])} }, 1500);`);
  await wait(3200);
  await capture(win, 'drawings-recede.png');
  const lv = await js('buddyInk.marks().map(m => m.level.toFixed(2)).join(" ")');
  await js(`fire('marks-settle')`); await wait(400);
  const lv2 = await js('buddyInk.marks().map(m => m.level.toFixed(2)).join(" ")');
  await js(`fire('mark', ${JSON.stringify({ kind: 'underline', x1: 610, y1: 85, x2: 930, y2: 85, label: 'Sender', seg: 3, order: 0, segMs: 0 })})`); await wait(500);
  const left = await js('buddyInk.marks().filter(m => !m.outAt).length');
  say(`drawings recede: levels while the 2nd segment shows ${lv}; after marks-settle ${lv2}; live marks after a 5th: ${left}`);

  // Calm (Focus / reduced motion): no draw-on, nib or pulse; each mark fades in over 150 ms at its staged time,
  // so a capture at 200 ms equals one at 1500 ms.
  await load('light');
  await js(`fire('settings',{motion:'minimal'}); ${[{ kind: 'circle', x: 643, y: 321, r: 28, label: 'Reply' }, { kind: 'arrow', x1: 400, y1: 600, x2: 640, y2: 545, label: 'Send', tone: 'ok' }, { kind: 'underline', x1: 600, y1: 200, x2: 900, y2: 200, tone: 'no' }]
    .map((m, i) => `fire('mark', ${JSON.stringify({ ...m, seg: i + 1, order: 0, segMs: 0 })});`).join('')} window.calmT0 = performance.now();`);
  await wait(200);
  const shot200 = await win.webContents.capturePage(), at = Math.round(await js('performance.now() - calmT0'));
  await wait(1300);
  const c200 = shot200.toBitmap(), c1500 = (await win.webContents.capturePage()).toBitmap();
  let diff = 0;
  for (let i = 0; i < c200.length; i += 4) if (Math.abs(c200[i] - c1500[i]) + Math.abs(c200[i + 1] - c1500[i + 1]) + Math.abs(c200[i + 2] - c1500[i + 2]) > 6) diff++;
  say(`drawings calm: capture at ~${at} ms vs 1500 ms: ${diff} pixels differ`);

  // buddyInk.draw p95 during a reveal of 8 marks (two segments) + a diagram card at 1920x1080.
  await load('dark', 1920, 1080);
  await js(`window.drawTimes = []; const orig = buddyInk.draw; buddyInk.draw = now => { const t = performance.now(); orig(now); drawTimes.push(performance.now() - t); }; 0`);
  const eight = [[200, 200], [500, 260], [800, 300], [1100, 240], [300, 700], [600, 760], [900, 820], [1200, 700]].map(([x, y], i) => ({ kind: ['circle', 'box', 'arrow', 'underline'][i % 4], x, y, r: 34, x1: x - 80, y1: y - 30, x2: x + 80, y2: y + 30, label: `Mark ${i + 1}`, ...(i % 4 && { tone: ['ok', 'no', 'warn'][i % 4 - 1] }), seg: 1 + (i >> 2), order: i % 4, segMs: 2000 }));
  await js(`${eight.slice(0, 4).map(m => `fire('mark', ${JSON.stringify(m)});`).join('')} fire('mark', ${JSON.stringify({ ...parseTag('[SKETCH:Flow|Fetch->OK?|OK?->Cache it:yes|OK?->Retry:no|Retry->Fetch]'), anchorX: 1500, anchorY: 400, seg: 1, order: 4, segMs: 2000 })});
    setTimeout(() => { ${eight.slice(4).map(m => `fire('mark', ${JSON.stringify(m)});`).join('')} }, 900);`);
  await wait(3200);
  const perf = await js(`(() => { const t = drawTimes.slice().sort((a, b) => a - b); return { n: t.length, p95: t[Math.floor(t.length * 0.95)] || 0, max: t[t.length - 1] || 0 }; })()`);
  const sw = !!process.env.BUDDY_PREVIEW_SOFTWARE;
  say(`drawings draw p95 ${perf.p95.toFixed(2)} ms (max ${perf.max.toFixed(2)}, ${perf.n} frames) at 1920x1080, software rendering ${sw ? 'on (budget 6 ms)' : 'off (budget 3 ms)'}`);
  await capture(win, 'drawings-perf-1920.png');
  }
}

// v0.6 learning behaviours (SPEC §10.7, Task 3): caption <-> mark tint, pinned marks under a new answer, the gesture
// demo of a demo ARROW and of an asked DRAG. Only IPC messages into this page: nothing touches the real cursor.
async function learningRuns({ win, js, load, sendSpace, say, out, wait }) {
  const shot = async name => { await settle(win); const img = await win.webContents.capturePage(); fs.writeFileSync(out(name), img.toPNG()); say('wrote', out(name)); return img; };
  const marksOf = text => { const p = new StreamParser(), segs = numberSteps([...p.push(text), ...p.end()]); return segs; };

  // Caption tint: one phrase naming two marks; the second shows 600 ms in (segMs 2000), captured after it.
  await load('light');
  await sendSpace(await win.webContents.capturePage());
  const [seg] = marksOf('[CIRCLE:643,321,27:Reply:screen1] [CIRCLE:649,539,34:Send:screen1:ok] Hit Reply to answer her and press Send once it reads right.');
  await js(`fire('cursor',{x:470,y:260}); fire('state',{mode:'speaking'}); fire('caption',{role:'buddy',text:${JSON.stringify(seg.text.trim())},append:false});
    ${seg.marks.map((m, order) => `fire('mark', ${JSON.stringify({ ...m, seg: 1, order, segMs: 2000 })});`).join('')} window.tintT0 = performance.now(); 0`);
  await wait(300);
  const early = await js('caption.phrases.at(-1).tints.length');
  await wait(1500);
  await shot('drawings-caption-tint.png');
  const tint = await js(`(() => { const ph = caption.phrases.at(-1), live = buddyInk.marks();
    return { early: ${early}, tints: ph.tints.map(t => ({ word: ph.text.slice(t.start, t.end), color: t.color })), marks: live.map(m => ({ label: m.label, tone: m.tone || 'accent', color: buddyTheme.marks.tones[m.tone || 'accent'], at: Math.round(m.start - m.arrive) })) }; })()`);
  say(`drawings-caption-tint: tints at 300 ms ${tint.early}, after the 2nd mark ${tint.tints.map(t => `"${t.word}" ${t.color}`).join(', ')}; marks ${tint.marks.map(m => `${m.label} ${m.tone} ${m.color} at ${m.at} ms`).join(', ')}; colours match ${tint.tints.length === 2 && tint.tints.every(t => tint.marks.some(m => m.label === t.word && m.color === t.color))}`);

  // Pinned: an answer's marks, "keep it" (hold on the press, then pin), a new question (marks-clear) and its marks.
  await load('light');
  await sendSpace(await win.webContents.capturePage());
  const first = marksOf('[BOX:0,0,245,840:Folders:screen1:fill] Your folders [CIRCLE:118,145,30:Drafts:screen1:tip] and drafts.');
  await js(`fire('state',{mode:'speaking'}); ${first.flatMap((s, si) => s.marks.map((m, order) => `fire('mark', ${JSON.stringify({ ...m, seg: si + 1, order, segMs: 900 })});`)).join('')} 0`);
  await wait(2200);
  await js(`fire('marks-settle'); fire('marks-hold')`); await wait(400);
  const heldLv = await js('buddyInk.marks().map(m => m.level.toFixed(2)).join(" ")');
  await js(`fire('marks-pin'); fire('marks-clear')`); await wait(300);
  const second = marksOf('[CIRCLE:643,321,27:Reply:screen1:ok] Reply here, [CIRCLE:730,321,31:Reply all:screen1:no] not to everyone.');
  await js(`fire('cursor',{x:900,y:200}); ${second.flatMap((s, si) => s.marks.map((m, order) => `fire('mark', ${JSON.stringify({ ...m, seg: si + 1, order, segMs: 900 })});`)).join('')} 0`);
  await wait(2400);
  await js(`fire('marks-settle')`); await wait(400); // the new answer is spoken: its marks at 100 %, the pins stay receded
  await shot('drawings-pinned.png');
  const pins = await js('buddyInk.marks().filter(m => !m.outAt).map(m => `${m.label}${m.pinned ? " (pinned)" : ""} ${m.level.toFixed(2)}`).join(", ")');
  await js(`fire('marks-clear')`); await wait(500);
  const afterClear = await js('buddyInk.marks().filter(m => !m.outAt).length');
  await js(`fire('marks-clear',{all:true})`); await wait(500);
  const afterAll = await js('buddyInk.marks().length');
  say(`drawings-pinned: held levels ${heldLv}; under a new answer ${pins}; after marks-clear ${afterClear} live (pins stay), after marks-clear {all} ${afterAll}`);

  // Gesture demo: a demo ARROW. Frames at press, mid-glide and release; every frame logs the pointer against the
  // trail head (alongPath of the drawn path at the trail's progress).
  await load('light');
  await sendSpace(await win.webContents.capturePage());
  const [demoSeg] = marksOf('[ARROW:330,560,640,690:drag it here:screen1:demo] Drag it down to here.');
  await js(`window.demoLog = []; const orig = buddyInk.draw; buddyInk.draw = now => { orig(now); if (target && target.demo) window.demoGlide = target.demo.tl.glide; const m = buddyInk.marks().find(x => x.demoState); const st = m && m.demoState;
      if (st && st.phase !== 'fly' && m.demo) { const pts = m.G.lines[0].pts, p = buddyMotion.alongPath(pts, st.u); demoLog.push({ t: Math.round(now), phase: st.phase, u: +st.u.toFixed(3), x: +body.x.toFixed(1), y: +body.y.toFixed(1), err: Math.hypot(body.x - p[0], body.y - p[1]), scale: +body.scale.toFixed(3) }); } };
    fire('cursor',{x:200,y:420}); fire('state',{mode:'speaking'}); fire('caption',{role:'buddy',text:'Drag it down to here.',append:false});
    ${demoSeg.marks.map((m, order) => `fire('mark', ${JSON.stringify({ ...m, seg: 1, order, segMs: 0 })});`).join('')} 0`);
  const phaseNow = () => js('(() => { const m = buddyInk.marks()[0]; return m && m.demoState ? { phase: m.demoState.phase, u: m.demoState.u, live: m.demo !== false } : null; })()');
  const until = async (pred, ms = 4000) => { const t = Date.now(); for (;;) { const s = await phaseNow(); if (s && pred(s)) return s; if (Date.now() - t > ms) return s; await wait(8); } };
  const frames = [];
  let st = await until(s => s.phase === 'press'); frames.push(['press', st, await shot('drawings-demo-press.png')]);
  st = await until(s => s.phase === 'glide' && s.u >= 0.45); frames.push(['mid-glide', st, await shot('drawings-demo-glide.png')]);
  st = await until(s => s.phase === 'release'); frames.push(['release', st, await shot('drawings-demo-release.png')]);
  await wait(2200);
  const dl = await js('demoLog');
  const back = await js('({ x: Math.round(body.x), y: Math.round(body.y), target: !!target })');
  // one strip: the three frames side by side (left 760 px of each)
  { const imgs = frames.map(f => f[2]), { width: w, height: h } = imgs[0].getSize(), cw = Math.round(w * 760 / 1412), sheet = Buffer.alloc(cw * 3 * h * 4);
    imgs.forEach((img, i) => { const b = img.toBitmap(); for (let y = 0; y < h; y++) b.copy(sheet, (y * cw * 3 + i * cw) * 4, y * w * 4, (y * w + cw) * 4); });
    fs.writeFileSync(out('drawings-demo.png'), nativeImage.createFromBitmap(sheet, { width: cw * 3, height: h }).toPNG()); say('wrote', out('drawings-demo.png')); }
  const maxErr = dl.reduce((a, r) => Math.max(a, r.err), 0), glides = dl.filter(r => r.phase === 'glide'), gms = glides.length ? glides.at(-1).t - glides[0].t : 0;
  say(`drawings-demo: frames ${frames.map(([n, s]) => `${n} (${s && s.phase} u ${s ? s.u.toFixed(2) : '-'})`).join(', ')}; ${dl.length} logged frames, pointer vs alongPath max error ${maxErr.toFixed(2)} px (want <= 3), pressed scale ${Math.min(...dl.map(r => r.scale))}, glide ~${gms} ms (timeline glide ${await js('window.demoGlide')} ms for the drawn path); after the hold the buddy is back by the cursor at ${back.x},${back.y} (target ${back.target})`);
  say(`drawings-demo samples: ${dl.filter((_, i) => i % Math.max(1, Math.floor(dl.length / 8)) === 0).map(r => `${r.phase} u${r.u} (${r.x},${r.y}) err ${r.err.toFixed(2)}`).join('; ')}`);

  // An asked DRAG: the buddy lands on the start (the pill and flight-arrived come then) and plays the demo once
  // along the dashed path while the pill waits. Then an unasked one answers flight-arrived at the demo's end, and
  // a calm one at once.
  await load('light');
  await js(`window.sent = []; buddy.send = (c, d) => sent.push({ c, d, t: performance.now() }); fire('cursor',{x:200,y:300}); fire('state',{mode:'speaking'});
    window.dragT0 = performance.now(); fire('action-pending', { id: 7, kind: 'drag', label: 'Drag', text: 'Drag to Archive', auto: false, waits: true, risky: false, x: 330, y: 560, x2: 760, y2: 690 }); 0`);
  const dragPhase = () => js('(() => { const d = target && target.demo; return d && d.t0 != null ? buddyMotion.demoAt(d.tl, performance.now() - d.t0) : null; })()');
  for (let t = Date.now(); Date.now() - t < 4000;) { const s = await dragPhase(); if (s && s.phase === 'glide' && s.u >= 0.4) break; await wait(8); }
  await shot('drawings-drag-asked.png');
  const asked = await js(`(() => ({ arrived: sent.filter(s => s.c === 'flight-arrived').map(s => Math.round(s.t - dragT0)), pill: !!buddyLabelMap().ghost }))()`);
  await wait(2600);
  const askedEnd = await js('({ x: Math.round(body.x), y: Math.round(body.y), demo: !!(target && target.demo), pill: !!buddyLabelMap().ghost })');
  await js(`fire('action-clear'); sent = []; window.dragT0 = performance.now(); fire('action-pending', { id: 8, kind: 'drag', label: 'Drag', text: 'Drag to Archive', auto: true, waits: false, risky: false, x: 330, y: 560, x2: 760, y2: 690 }); 0`);
  await wait(3800);
  const auto = await js(`(() => ({ arrived: sent.filter(s => s.c === 'flight-arrived').map(s => Math.round(s.t - dragT0)), at: { x: Math.round(body.x), y: Math.round(body.y) } }))()`);
  await js(`fire('action-clear'); fire('settings',{motion:'minimal'}); sent = []; window.dragT0 = performance.now(); fire('action-pending', { id: 9, kind: 'drag', label: 'Drag', text: 'Drag to Archive', auto: true, waits: false, risky: false, x: 330, y: 560, x2: 760, y2: 690 }); 0`);
  await wait(500);
  const calmArr = await js(`sent.filter(s => s.c === 'flight-arrived').map(s => Math.round(s.t - dragT0))`);
  const total = buddyTimeline({ pts: [[330, 560], [760, 690]] });
  say(`drawings-drag-asked: flight-arrived at ${asked.arrived.join('/') || '-'} ms (on landing), pill shown mid-demo ${asked.pill}; after the demo the buddy is back on the start at ${askedEnd.x},${askedEnd.y} (demo over ${!askedEnd.demo}, pill ${askedEnd.pill}). Unasked: flight-arrived at ${auto.arrived.join('/') || '-'} ms (flight + demo, demo total ${total} ms; main's fallback ${total + 1500} ms), buddy on the drop point at ${auto.at.x},${auto.at.y}. Calm: flight-arrived at ${calmArr.join('/') || '-'} ms`);
}
const buddyTimeline = m => require('../../src/overlay/motion').demoTimeline(m.pts || [[m.x1, m.y1], [m.x2, m.y2]]).total;

// v0.6 primitives (SPEC §10.5): real answer text through StreamParser and numberSteps, mapped like main (the
// page is the screenshot at 1:1), zoom crops cut from the bare background like main cuts the thumbnail.
const PRIM_SCENES = [
  ['regions', '[BOX:0,0,245,840:Folders:screen1:fill] These are your folders, [BOX:246,0,576,840:Messages:screen1:fill] your messages [BOX:577,0,1412,840:Reading pane:screen1:fill] and the reading pane. [CALLOUT:76,77:3 unread / drops as you read:screen1] The number is your unread mail.'],
  ['sequence', '[SPOTLIGHT:600,298,1390,565:screen1] Here is how. [CIRCLE:643,321,27:Reply:screen1:ok] Click Reply, [CIRCLE:730,321,31:Reply all:screen1:no] not Reply all. [BOX:610,353,1380,506:Type here:screen1] Type your answer [CIRCLE:649,539,34:Send:screen1] then send it.'],
  ['zoom-brace', '[BOX:606,66,868,88:Sender:screen1:zoom] That is the sender. [BOX:622,162,1372,208:Asks for RSVP:screen1:brace warn] She wants an answer [ARROW:390,24,620,70:same person:screen1:link] from the same person. [CALLOUT:780,321:Sends to everyone:screen1:tip] Careful with Reply all. [SKETCH:flow|How replies work|Sender->Reply:writes|Reply->Sent]'],
  ['route', '[HIGHLIGHT:14,62,232,92:screen1:tip] Start in the Inbox. [UNDERLINE:20,192,76,192:screen1:warn] Not the archive. [ARROW:390,45,643,321,995,429,649,539:to Send:screen1] Open the mail, reply, type, then send.'],
  ['forms', '[POINT:1100,700:screen1] Here. [ARROW:300,600,500,700:drag it:screen1:demo] Drag it down, [ARROW:900,640,1100,620:steady:screen1:still] keep it steady. [POINT:118,145:Drafts:screen1:ok] Drafts live here, [BOX:15,97,233,128:Sent:screen1:no] not under Sent.'],
];
const LAYOUT_TAGS = ['[SKETCH:Order flow|Open->In progress:assign|In progress->Done:verify|Open->Cancelled]', '[SKETCH:tree|Team|Lead->Design|Lead->Build|Build->Web|Build->Mobile]',
  '[SKETCH:timeline|Your order|Placed=Mon 3|Packed=Mon 3|Shipped=Tue 4|Delivered=Thu 6]', '[SKETCH:cycle|PDCA|Plan->Do|Do->Check|Check->Act|Act->Plan]',
  '[SKETCH:bars|Orders by status|Open=12|In progress=5|Done=30|Cancelled=3]', '[SKETCH:compare|Free vs Pro|Free=2 apps;Ads;Community help|Pro=Unlimited apps;No ads;Priority support;Sync]'];

function answerMarks(text) {
  const p = new StreamParser(), segs = numberSteps([...p.push(text), ...p.end()]);
  const marks = [];
  segs.forEach((s, si) => s.marks.forEach((m, order) => marks.push({ ...m, ...(m.kind === 'sketch' && { anchorX: 700, anchorY: 420 }), seg: si + 1, order, segMs: 1400 })));
  return { marks, dropped: p.dropped.length };
}

async function primitiveRuns({ win, js, load, sendSpace, say, out, wait }) {
  const { cropRect, zoomSource } = require('../../src/overlay/layout');
  for (const bg of ['light', 'dark', 'busy']) {
    const shots = [];
    for (const [name, text] of PRIM_SCENES) {
      await load(bg);
      const scale = await js('devicePixelRatio');
      const bare = await win.webContents.capturePage();
      await sendSpace(bare);
      const { marks } = answerMarks(text);
      for (const m of marks) if ((m.forms || []).includes('zoom')) { // like main's withCrop
        const r = cropRect(zoomSource(m), 1412, 840);
        m.crop = `data:image/jpeg;base64,${bare.crop({ x: Math.round(r.x * scale), y: Math.round(r.y * scale), width: Math.round(r.w * scale), height: Math.round(r.h * scale) }).toJPEG(85).toString('base64')}`;
        m.cropBox = r;
      }
      // segments arrive as speech plays: 700 ms apart
      const bySeg = [...new Set(marks.map(m => m.seg))];
      await js(`fire('state',{mode:'speaking'}); ${bySeg.map((s, i) => `setTimeout(() => { ${marks.filter(m => m.seg === s).map(m => `fire('mark', ${JSON.stringify(m)});`).join('')} }, ${i * 700});`).join('')} 0`);
      await wait(bySeg.length * 700 + 2600);
      if (name !== 'route') { await js(`fire('marks-settle')`); await wait(450); } // the route is captured while it is spoken (chevrons)
      const img = await win.webContents.capturePage();
      fs.writeFileSync(out(`drawings-prim-${bg}-${name}.png`), img.toPNG());
      shots.push(img);
      const r = await js(`(() => {
        const X = buddyInk.extras(), map = buddyLabelMap(), grid = window.previewGrid, live = buddyInk.marks().filter(m => m.start != null && !m.outAt);
        const subj = live.filter(m => m.kind !== 'spotlight').map(m => ({ uid: m.uid, boxes: buddyLayout.markBoxes(m) }));
        const keyed = Object.entries(map).filter(([k]) => /^[mczrks]\\d/.test(k));
        const covered = keyed.filter(([k, rc]) => subj.some(s => String(s.uid) !== k.slice(1) && s.boxes.some(b => buddyLayout.overlapArea(rc, b) > 0))).map(([k]) => k);
        const busy = [...X.callouts.map(c => c.rect), ...X.lenses.map(l => l.rect), ...buddyInk.marks().filter(m => m.card).map(m => ({ x: m.card.x, y: m.card.y, w: m.card.W, h: m.card.H }))].map(rc => buddyLayout.busyFraction(rc, grid));
        const tones = new Set(live.filter(m => ['ok', 'no', 'warn', 'tip'].includes(m.tone)).map(m => m.tone));
        return {
          overlaps: buddyLayout.countOverlaps(buddyLabels()), covered, pairs: Object.entries(map).flatMap(([a, ra], i, e) => e.slice(i + 1).filter(([, rb]) => buddyLayout.overlapArea(ra, rb) > 0).map(([b, rb]) => a + '/' + b + ' [' + [ra.x, ra.y, ra.w, ra.h].map(Math.round) + '|' + [rb.x, rb.y, rb.w, rb.h].map(Math.round) + ']')),
          busyMax: busy.length ? Math.max(...busy) : null,
          crossings: [...X.callouts, ...X.lenses, ...X.links].reduce((s, l) => s + l.crossed, 0), crossWho: [['callout', X.callouts], ['lens', X.lenses], ['link', X.links]].filter(([, l]) => l.some(x => x.crossed)).map(([k]) => k).join('+'),
          lens: X.lenses.map(l => ({ whole: !l.size.cropped && Math.abs(l.size.w - l.src.w * l.size.scale) < 1, img: l.img, scale: +l.size.scale.toFixed(2) })),
          stampOnLabel: X.stamps.filter(s => map['m' + s.uid] && buddyLayout.overlapArea(s.rect, map['m' + s.uid]) > 0).length, stamps: X.stamps.length,
          legendOk: !!X.legend === (tones.size >= 2), legend: X.legend ? X.legend.tones.join('/') : 'none', meanings: tones.size, links: X.links.length,
        };
      })()`);
      say(`drawings-prim-${bg}-${name}: label overlaps ${r.overlaps}${r.pairs.length ? ` (${r.pairs.join(', ')})` : ''}, subject-covered ${r.covered.length}${r.covered.length ? ` (${r.covered.join(', ')})` : ''}, busy overlap of callouts/lenses/sketch ${r.busyMax == null ? '-' : `${(r.busyMax * 100).toFixed(1)}%`}, leader crossings ${r.crossings}${r.crossWho ? ` (${r.crossWho})` : ''}, lens ${r.lens.length ? JSON.stringify(r.lens) : '-'}, stamps ${r.stamps} (on own label ${r.stampOnLabel}), legend ${r.legend} with ${r.meanings} meanings (rule ok ${r.legendOk}), links back ${r.links}`);
    }
    // 2 x 3 sheet of the scenes (full resolution)
    const { width: w, height: h } = shots[0].getSize(), cols = 2, rows = Math.ceil(shots.length / cols), sheet = Buffer.alloc(w * cols * h * rows * 4, 0x22);
    for (let i = 3; i < sheet.length; i += 4) sheet[i] = 255; // opaque dark filler
    shots.forEach((img, i) => { const b = img.toBitmap(), ox = (i % cols) * w, oy = Math.floor(i / cols) * h; for (let y = 0; y < h; y++) b.copy(sheet, ((oy + y) * w * cols + ox) * 4, y * w * 4, (y + 1) * w * 4); });
    fs.writeFileSync(out(`drawings-primitives-${bg}.png`), nativeImage.createFromBitmap(sheet, { width: w * cols, height: h * rows }).toPNG());
    say('wrote', out(`drawings-primitives-${bg}.png`));
  }

  // Every diagram layout on the dark editor, one card per capture, cut out into a 3 x 2 sheet.
  const CW = 640, CH = 500, cells = [];
  for (const tag of LAYOUT_TAGS) {
    await load('dark');
    const scale = await js('devicePixelRatio');
    await sendSpace(await win.webContents.capturePage());
    const { marks, dropped } = answerMarks(`Here is a picture. ${tag} Like that.`);
    await js(`fire('cursor',{x:700,y:420}); ${marks.map(m => `fire('mark', ${JSON.stringify(m)});`).join('')} 0`);
    await wait(3200);
    const img = await win.webContents.capturePage();
    const c = await js(`(() => { const s = buddyInk.marks().find(m => m.card); const C = s.card, rects = C.nodes.flatMap(n => [n, ...(n.points || []), ...(n.dateRect ? [n.dateRect] : [])]);
      let ov = 0; for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (buddyLayout.overlapArea(rects[i], rects[j]) > 0) ov++;
      return { kind: C.kind, x: C.x, y: C.y, W: C.W, H: C.H, ov, n: C.nodes.length }; })()`);
    say(`drawings-layout ${c.kind}: card ${Math.round(c.W)}x${Math.round(c.H)}, ${c.n} nodes, node overlaps ${c.ov}, dropped ${dropped}`);
    cells.push({ img, c, scale });
  }
  const s0 = cells[0].scale, SW = Math.round(CW * s0), SH = Math.round(CH * s0), cols = 3, sheet = Buffer.alloc(SW * cols * SH * 2 * 4);
  for (let i = 0; i < sheet.length; i += 4) { sheet[i] = 0x1e; sheet[i + 1] = 0x1e; sheet[i + 2] = 0x1e; sheet[i + 3] = 255; }
  cells.forEach(({ img, c }, i) => {
    const b = img.toBitmap(), { width: iw, height: ih } = img.getSize(), ox = (i % cols) * SW, oy = Math.floor(i / cols) * SH;
    const sx = Math.round((c.x + c.W / 2) * s0 - SW / 2), sy = Math.round((c.y + c.H / 2) * s0 - SH / 2);
    for (let y = 0; y < SH; y++) { const yy = sy + y; if (yy < 0 || yy >= ih) continue; const x0 = Math.max(0, sx), x1 = Math.min(iw, sx + SW); if (x1 > x0) b.copy(sheet, ((oy + y) * SW * cols + ox + (x0 - sx)) * 4, (yy * iw + x0) * 4, (yy * iw + x1) * 4); }
  });
  fs.writeFileSync(out('drawings-layouts.png'), nativeImage.createFromBitmap(sheet, { width: SW * cols, height: SH * 2 }).toPNG());
  say('wrote', out('drawings-layouts.png'));
}

// ---------- v0.6 Task 4: the gallery and the mockup scenes (SPEC §10.10) ----------
// An answer as main plays it: StreamParser + numberSteps, each segment's point and marks mapped by main's own
// mapping (src/mapping.js: mapPoint, mapMark, withCrop) onto `screens`, stamped {segMs, seg, order} like main's
// seg-start, and fired as each segment's speech would start (segMs ~65 ms per spoken character, `pace` scales it).
const { mapPoint, mapMark, withCrop } = require('../../src/mapping');
function playAnswer(text, screens, pace = 1) {
  const p = new StreamParser(), segs = numberSteps([...p.push(text), ...p.end()]);
  let t = 0, n = 0;
  const plan = segs.map(s => {
    const ms = Math.round(Math.max(900, s.text.trim().length * 65) * pace), at = t; t += ms;
    const point = s.point ? { ...mapPoint(s.point, screens), step: s.point.step } : null;
    const marks = s.marks.map(m => withCrop(m, mapMark(m, screens), screens)).filter(Boolean);
    const stamp = marks.length ? { segMs: ms, seg: ++n } : null;
    return { at, ms, text: s.text.trim(), point, marks: marks.map((m, order) => ({ ...m, ...stamp, order })) };
  });
  const js = plan.map(s => `setTimeout(() => { ${s.point ? `fire('point', ${JSON.stringify(s.point)});` : ''}${s.marks.map(m => `fire('mark', ${JSON.stringify(m)});`).join('')} }, ${s.at});`).join('');
  return { js, total: t, plan, dropped: p.dropped.length };
}
// The page's bare capture as main's shot: screenshot pixels = page DIPs, the image at that size (for withCrop).
function shotOf(bare, w, h, cursor) {
  const shot = { display: { id: 1, bounds: { x: 0, y: 0, width: w, height: h } }, width: w, height: h, hasCursor: true, cursorX: cursor.x, cursorY: cursor.y };
  return [Object.defineProperty(shot, 'image', { value: bare.resize({ width: w, height: h, quality: 'best' }) })];
}
// Layout checks on what is live now: label overlaps, plates on another mark's subject, busy share and quiet-rect use
// of callouts / lenses / cards, leader crossings, stamps on their own label, the legend rule, first-visible times.
const sceneChecks = js => js(`(() => {
  const X = buddyInk.extras(), map = buddyLabelMap(), grid = window.previewGrid, live = buddyInk.marks().filter(m => m.start != null && !m.outAt);
  const subj = live.filter(m => m.kind !== 'spotlight').map(m => ({ uid: m.uid, boxes: buddyLayout.markBoxes(m) }));
  const covered = Object.entries(map).filter(([k]) => /^[mczrks]\\d/.test(k)).filter(([k, rc]) => subj.some(s => String(s.uid) !== k.slice(1) && s.boxes.some(b => buddyLayout.overlapArea(rc, b) > 0))).map(([k]) => k);
  const plates = [...X.callouts.map(c => c.rect), ...X.lenses.map(l => l.rect), ...live.filter(m => m.card).map(m => ({ x: m.card.x, y: m.card.y, w: m.card.W, h: m.card.H }))];
  const quiet = grid ? buddyLayout.quietRects(grid, { minW: 120, minH: 60 }) : [];
  const inQuiet = rc => quiet.some(q => buddyLayout.overlapArea(rc, q) >= rc.w * rc.h * 0.9);
  const tones = new Set(live.filter(m => ['ok', 'no', 'warn', 'tip'].includes(m.tone)).map(m => m.tone));
  const lm = Object.entries(map), pairs = [];
  lm.forEach(([a, r], i) => lm.slice(i + 1).forEach(([b, q]) => { if (buddyLayout.overlapArea(r, q) > 0) pairs.push(a + '/' + b); }));
  return { overlaps: buddyLayout.countOverlaps(buddyLabels()), pairs, covered: covered.length, coveredWho: covered, plates: plates.length, quietUse: plates.filter(inQuiet).length,
    busyMax: plates.length && grid ? Math.max(...plates.map(rc => buddyLayout.busyFraction(rc, grid))) : null,
    crossings: [...X.callouts, ...X.lenses, ...X.links].reduce((s, l) => s + l.crossed, 0), links: X.links.length,
    stampOnLabel: X.stamps.filter(s => map['m' + s.uid] && buddyLayout.overlapArea(s.rect, map['m' + s.uid]) > 0).length,
    lensWhole: X.lenses.every(l => !l.size.cropped), legendOk: !!X.legend === (tones.size >= 2), live: live.length,
    firstVisible: live.map(m => Math.round(m.start - m.arrive)) };
})()`);
const fmtChecks = r => `label overlaps ${r.overlaps}${r.pairs?.length ? ` (${r.pairs.join(', ')})` : ''}, subject-covered ${r.covered}${r.covered ? ` (${r.coveredWho.join(', ')})` : ''}, quiet-rect use ${r.quietUse}/${r.plates}, busy overlap of callouts/lenses/sketches ${r.busyMax == null ? '-' : `${(r.busyMax * 100).toFixed(1)}%`}, leader crossings ${r.crossings}, links back ${r.links}, stamps on own label ${r.stampOnLabel}, lens whole ${r.lensWhole}, legend rule ok ${r.legendOk}`;
const drawTimer = js => js(`(() => { window.drawTimes = []; if (!window.drawWrapped) { const orig = buddyInk.draw; buddyInk.draw = now => { const t = performance.now(); orig(now); window.drawTimes && drawTimes.push(performance.now() - t); }; window.drawWrapped = true; } return 0; })()`);
const drawP95 = js => js(`(() => { const t = drawTimes.slice().sort((a, b) => a - b); return +(t[Math.floor(t.length * 0.95)] || 0).toFixed(2); })()`);
const tagsOf = text => text.match(/\[[^\]]+\]/g).join(' ');

// Gallery cells: [name, view, answer text, options]. Each cell is its own small screen (470 x 350) cut from the
// 1412 x 840 page at the view's offset; coordinates are cell pixels. View A: the reply buttons (Reply 83,81 / Reply
// all 170,81 / Forward 266,81 / the reply box / Send 89,299); B: folders + message list (Inbox count "(3)" 74,77, Drafts
// 42,145); C: the reading pane header (sender line 16-403 x 46-68); D: the mail body (the date line 37-466 x 92-116, sign-off lines 37-90 x 162-202).
// buddy: the cell flies the buddy (rendered in a fresh page); spoken: captured while its segment still plays.
const GV = { A: [560, 240], B: [0, 0], C: [590, 20], D: [590, 70] };
const GALLERY = [
  ['POINT + pin', 'B', '[POINT:118,77:Inbox:screen1][POINT:42,145:Drafts:screen1] Your inbox, and your drafts.', { buddy: true }],
  ['CIRCLE', 'A', '[CIRCLE:83,81,30:Reply:screen1] Click Reply.'],
  ['BOX', 'B', '[BOX:250,90,466,168:Build bot:screen1] This one is from the build bot.'],
  ['HIGHLIGHT', 'D', '[HIGHLIGHT:30,90,466,118:screen1] This line has the date.'],
  ['UNDERLINE', 'C', '[UNDERLINE:18,72,276,72:screen1] Here is who sent it.'],
  ['ARROW', 'A', '[ARROW:360,30,110,70:Reply:screen1] Start with Reply.'],
  ['ARROW route', 'A', '[ARROW:83,104,230,190,96,284:to Send:screen1] Reply, type, then send.', { spoken: true }],
  ['ARROW route · still', 'A', '[ARROW:83,104,230,190,96,284:to Send:screen1:still] Reply, type, then send.', { spoken: true }],
  ['SPOTLIGHT', 'A', '[SPOTLIGHT:40,58,318,104:screen1] These three buttons answer her.'],
  ['CALLOUT', 'B', '[CALLOUT:74,77:Unread messages:screen1] That number is your unread mail.'],
  ['CALLOUT · two lines', 'B', '[CALLOUT:74,77:3 unread / drops as you read:screen1] Three are unread.'],
  ['step badges', 'A', '[CIRCLE:83,81,30:Reply:screen1] Click Reply, [BOX:49,114,466,266:Type here:screen1] type, [BOX:44,276,136,322:Send:screen1] then send.'],
  ['ok', 'A', '[CIRCLE:83,81,30:Reply:screen1:ok] Use Reply.'],
  ['no', 'A', '[CIRCLE:170,81,32:Reply all:screen1:no] Not Reply all.'],
  ['warn', 'A', '[BOX:222,63,310,99:Forward:screen1:warn] Careful with Forward.'],
  ['tip', 'B', '[CIRCLE:42,145,26:Drafts:screen1:tip] Unsent mail waits in Drafts.'],
  ['stamps + legend', 'A', '[CIRCLE:83,81,30:Reply:screen1:ok] Reply, [CIRCLE:170,81,32:Reply all:screen1:no] not Reply all.'],
  ['ARROW · no', 'A', '[ARROW:380,20,190,64:not this:screen1:no] Not this one.'],
  ['zoom', 'B', '[BOX:60,64,90,90:Unread count:screen1:zoom] Three unread mails.'],
  ['fill', 'B', '[BOX:0,0,245,330:Folders:screen1:fill] Your folders [BOX:246,0,470,330:Messages:screen1:fill] and your messages.'],
  ['brace', 'D', '[BOX:34,158,95,206:Her sign-off:screen1:brace] That is her sign-off.'],
  ['link', 'B', '[ARROW:74,77,254,44:one of the 3:screen1:link] That mail is one of the three.'],
  ['demo', 'B', '[ARROW:330,215,60,179:to Archive:screen1:demo] Drag it onto Archive.', { buddy: true, wait: 4200 }],
  ['HIGHLIGHT · warn', 'D', '[HIGHLIGHT:30,90,466,118:screen1:warn] Mind the Thursday deadline.'],
];
const CELL = { w: 470, h: 350 };

// One background's gallery -> drawings-gallery-{light,dark,busy}.png, with per-mark legibility (core pixels vs the
// bare cell) and the layout checks summed over its cells.
async function galleryRuns({ win, js, load, sendSpace, say, out, wait, coreMasks, legibility }, name) {
  const bg = name === 'dark' ? 'editor' : name, dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'buddy-gallery-'));
  try {
    const cells = [], leg = [], sum = { overlaps: 0, covered: 0, crossings: 0, stampOnLabel: 0, busy: 0, legend: true, lens: true };
    let fresh = true;
    const order = GALLERY.map((c, i) => i).sort((a, b) => !!GALLERY[a][3]?.buddy - !!GALLERY[b][3]?.buddy); // buddy cells last, each in a fresh page
    for (const i of order) {
      const [title, view, text, opt = {}] = GALLERY[i];
      if (fresh || opt.buddy) { await load(bg, CELL.w, CELL.h); fresh = !!opt.buddy; }
      const [ox, oy] = bg === 'light' ? GV[view] : [0, 0]; // the editor and the gradient show their top-left: code and text under every mark
      await js(`fire('marks-clear',{all:true}); setView(${ox}, ${oy}); 0`);
      await wait(420); await settle(win);
      const scale = await js('devicePixelRatio'), bare = await win.webContents.capturePage();
      await sendSpace(bare);
      const cursor = { x: CELL.w - 30, y: CELL.h - 30 }, { js: fire, total } = playAnswer(text, shotOf(bare, CELL.w, CELL.h, cursor), 0.5);
      await js(`${opt.buddy ? `fire('cursor', ${JSON.stringify(cursor)});` : ''} fire('state',{mode:'speaking'}); ${fire} 0`);
      await wait(opt.wait || total + 1300);
      if (!opt.spoken) { await js(`fire('marks-settle')`); await wait(400); }
      await settle(win);
      const img = await win.webContents.capturePage(), r = await sceneChecks(js);
      for (const k of ['overlaps', 'covered', 'crossings', 'stampOnLabel']) sum[k] += r[k];
      sum.busy = Math.max(sum.busy, r.busyMax || 0); sum.legend &&= r.legendOk; sum.lens &&= r.lensWhole;
      if (r.overlaps || r.covered || r.crossings) say(`  gallery ${name} "${title}": ${fmtChecks(r)}`);
      for (const l of legibility(bare.toBitmap(), img, img.getSize().width, await coreMasks(scale), scale)) leg.push({ ...l, cell: title });
      const file = path.join(dir, `${i}.png`); fs.writeFileSync(file, img.toPNG());
      cells[i] = { file, title, tags: tagsOf(text) };
    }
    const strokes = leg.filter(r => r.pct != null && r.kind !== 'highlight'), hl = leg.filter(r => r.pct != null && r.kind === 'highlight');
    const min = strokes.reduce((a, r) => (r.pct < a.pct ? r : a), { pct: 101 }), low = strokes.filter(r => r.pct < 90);
    say(`drawings-gallery-${name}: ${GALLERY.length} cells, label overlaps ${sum.overlaps}, subject-covered ${sum.covered}, leader crossings ${sum.crossings}, stamps on own label ${sum.stampOnLabel}, lens whole ${sum.lens}, legend rule ok ${sum.legend}, busy overlap of callouts/lenses max ${(sum.busy * 100).toFixed(1)}%; legibility min ${min.pct}% (${min.cell}: ${min.kind}/${min.tone}) over ${strokes.length} marks, < 90 %: ${low.length ? low.map(r => `${r.cell} ${r.kind}/${r.tone} ${r.pct}%`).join(', ') : 'none'}; highlight bars ${hl.map(r => `${r.cell} ${r.pct}%`).join(', ')}`);
    await sheet(win, dir, cells, 3, out(`drawings-gallery-${name}.png`), name === 'light' ? '#e9eaee' : '#111113', name === 'light' ? '#1f2937' : '#d4d4d8');
    say('wrote', out(`drawings-gallery-${name}.png`));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Every diagram layout, each on its own 640 x 500 editor screen with the cursor in the middle, and a link back from
// an on-screen brace to the card node that shares its word -> drawings-gallery-layouts.png.
const GALLERY_LAYOUTS = [
  ['flow', 'Here is the flow. [SKETCH:Order flow|Open->In progress:assign|In progress->Done:verify|Open->Cancelled]'],
  ['tree', 'Who does what. [SKETCH:tree|Team|Lead->Design|Lead->Build|Build->Web|Build->Mobile]'],
  ['timeline', 'Your order. [SKETCH:timeline|Your order|Placed=Mon 3|Packed=Mon 3|Shipped=Tue 4|Delivered=Thu 6]'],
  ['cycle', 'Round and round. [SKETCH:cycle|PDCA|Plan->Do|Do->Check|Check->Act|Act->Plan]'],
  ['bars', 'By status. [SKETCH:bars|Orders by status|Open=12|In progress=5|Done=30|Cancelled=3]'],
  ['compare', 'The two plans. [SKETCH:compare|Free vs Pro|Free=2 apps;Ads;Community help|Pro=Unlimited apps;No ads;Priority support;Sync]'],
];
async function layoutGallery({ win, js, load, sendSpace, say, out, wait }) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'buddy-layouts-')), cells = [];
  try {
    const run = async (text, w, h, cursor) => {
      await load('editor', w, h);
      const bare = await win.webContents.capturePage();
      await sendSpace(bare);
      const { js: fire, total } = playAnswer(typeof text === 'function' ? await text() : text, shotOf(bare, w, h, cursor), 0.5);
      await js(`fire('state',{mode:'speaking'}); ${fire} 0`);
      await wait(total + 2400); await js(`fire('marks-settle')`); await wait(400); await settle(win);
      return win.webContents.capturePage();
    };
    for (const [i, [title, text]] of GALLERY_LAYOUTS.entries()) {
      const img = await run(text, 640, 500, { x: 320, y: 250 }), file = path.join(dir, `${i}.png`);
      fs.writeFileSync(file, img.toPNG());
      const c = await js(`(() => { const C = buddyInk.marks().find(m => m.card).card, rects = C.nodes.flatMap(n => [n, ...(n.points || []), ...(n.dateRect ? [n.dateRect] : [])]);
        let ov = 0; for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (buddyLayout.overlapArea(rects[i], rects[j]) > 0) ov++;
        return { W: C.W, H: C.H, ov, n: C.nodes.length, inside: C.x >= 0 && C.y >= 0 && C.x + C.W <= innerWidth && C.y + C.H <= innerHeight }; })()`);
      say(`drawings-gallery-layout ${title}: card ${Math.round(c.W)}x${Math.round(c.H)}, ${c.n} nodes, node overlaps ${c.ov}, on screen ${c.inside}`);
      cells.push({ file, title, tags: tagsOf(text) });
    }
    let linkText = '';
    const img = await run(async () => {
      const a = await js('codeBlock(6, 9)');
      return (linkText = `[BOX:${a.x1 - 4},${a.y1},${a.x2 + 4},${a.y2}:Retry loop:screen1:brace] This loop tries again. [SKETCH:How it ends|Fetch->Retry:fails warn|Retry->Fetch|Fetch->Done:ok] So it either finishes or retries.`);
    }, 1100, 500, { x: 800, y: 300 });
    say(`drawings-gallery-layout link back: ${fmtChecks(await sceneChecks(js))}`);
    const file = path.join(dir, 'link.png'); fs.writeFileSync(file, img.toPNG());
    cells.push({ file, title: 'link back', tags: tagsOf(linkText), wide: true });
    await sheet(win, dir, cells, 3, out('drawings-gallery-layouts.png'), '#111113', '#d4d4d8');
    say('wrote', out('drawings-gallery-layouts.png'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// A captioned contact sheet: each cell's capture at 1:1 with its name and tag string under it.
async function sheet(win, dir, cells, cols, file, bg, fg) {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:${bg}}body{display:inline-grid;grid-template-columns:repeat(${cols},auto);gap:18px 14px;padding:16px;font:13px/18px Segoe UI,sans-serif}
    figure{margin:0}img{display:block;border-radius:10px;box-shadow:0 0 0 1px rgba(127,127,127,.28)}.wide{grid-column:span 2}
    figcaption{padding:7px 2px 0;color:${fg};max-width:var(--w)}b{font-weight:600}code{display:block;margin-top:2px;font:11px/15px Cascadia Mono,Consolas,monospace;opacity:.75;overflow-wrap:anywhere}</style>
    ${cells.map(c => `<figure${c.wide ? ' class="wide"' : ''}><img src="${path.basename(c.file)}"><figcaption><b>${esc(c.title)}</b><code>${esc(c.tags)}</code></figcaption></figure>`).join('')}`;
  const page = path.join(dir, 'sheet.html'); fs.writeFileSync(page, html);
  win.setContentSize(2400, 1200);
  await win.loadFile(page);
  const size = await win.webContents.executeJavaScript(`Promise.all([...document.images].map(i => i.decode())).then(() => {
    document.querySelectorAll('figure').forEach(f => { const i = f.querySelector('img'), w = i.naturalWidth / devicePixelRatio; i.style.width = w + 'px'; f.style.setProperty('--w', w + 'px'); });
    const b = document.body.getBoundingClientRect(); return { w: Math.ceil(b.width), h: Math.ceil(b.height) }; })`);
  win.setContentSize(size.w, size.h);
  await new Promise(r => setTimeout(r, 400)); await settle(win);
  fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
}

// The four mockups' scenes re-created from real answer text (SPEC §10.10 Task 4): parsed, numbered and mapped like
// main, played at speech pace, captured at mid-reveal (-mid) and after the reveal (speech done: marks-settle).
// The live cap (8 marks, SPEC §10.2; region fills, braces, sketches and the spotlight not counted) keeps every mark
// of one answer up: the spatial answer's callout, regions and lens all stay after the reveal.
const MOCKUP_SCENES = [
  ['spatial', 'light', () => '[CALLOUT:74,77:3 unread / drops as you read:screen1] You have three unread mails. '
    + 'The screen has three parts: [BOX:0,0,245,840:Folders:screen1:fill] your folders, [BOX:246,0,576,840:Messages:screen1:fill] the message list '
    + '[BOX:577,0,1412,840:Reading pane:screen1:fill] and the open mail. [BOX:606,66,868,88:Sender:screen1:zoom] This line says who sent it.'],
  ['sequence', 'light', () => '[SPOTLIGHT:600,298,1390,565:screen1] Here is how to answer only Dana. [CIRCLE:643,321,27:Reply:screen1:ok] Click Reply, '
    + '[CIRCLE:730,321,31:Reply all:screen1:no] not Reply all, that writes to everyone. [ARROW:720,392,930,446,684,526:to Send:screen1] Then type your answer and send it.'],
  ['structure', 'editor', async js => {
    const [hl, a] = await js('[codeRect(4), codeBlock(6, 9)]');
    return `[HIGHLIGHT:${hl.x1 - 6},${hl.y1},${hl.x2 + 6},${hl.y2}:screen1] First it fetches the order. [BOX:${a.x1 - 4},${a.y1},${a.x2 + 4},${a.y2}:Retry up to 3x:screen1:brace warn] `
      + 'If that fails, this loop tries again, waiting longer each time. [SKETCH:How loadOrder works|Fetch->OK?|OK?->Cache it:yes ok|OK?->Retry:no|Retry->Fetch:up to 3x warn|Cache it:ok] Here is the whole flow.';
  }, '[SKETCH:bars|Wait before each retry|try 1=250|try 2=500|try 3=1000] Each wait doubles: 250, then 500, then 1000 milliseconds.', { x: 1000, y: 330 }],
];
async function mockupScenes({ win, js, load, sendSpace, say, out, wait }) {
  for (const [name, bg, answer, second, cursor = { x: 1180, y: 690 }] of MOCKUP_SCENES) {
    await load(bg);
    const bare = await win.webContents.capturePage();
    await sendSpace(bare);
    const text = await answer(js), screens = shotOf(bare, 1412, 840, cursor);
    const { js: fire, total, plan, dropped } = playAnswer(text, screens);
    await drawTimer(js);
    await js(`fire('cursor', ${JSON.stringify(cursor)}); fire('state',{mode:'speaking'}); ${fire} 0`);
    const mid = plan[Math.floor(plan.length / 2)];
    await wait(mid.at + mid.ms * 0.6);
    await settle(win); fs.writeFileSync(out(`drawings-${name}-mid.png`), (await win.webContents.capturePage()).toPNG());
    const rm = await sceneChecks(js);
    await wait(Math.max(0, total - (mid.at + mid.ms * 0.6)) + 1600);
    await js(`fire('marks-settle'); fire('state',{mode:'idle'})`); await wait(700);
    await settle(win); fs.writeFileSync(out(`drawings-${name}.png`), (await win.webContents.capturePage()).toPNG());
    const ra = await sceneChecks(js), p95 = await drawP95(js);
    const firsts = plan.filter(s => s.marks.length).map(s => `${s.marks.map(m => m.kind + (m.tone ? `/${m.tone}` : '') + (m.forms ? `/${m.forms.join('+')}` : '')).join('+')} at ${s.at} ms (segMs ${s.ms})`).join('; ');
    say(`drawings-${name}: ${plan.reduce((n, s) => n + s.marks.length, 0)} marks in ${plan.length} segments (dropped ${dropped}): ${firsts}`);
    say(`drawings-${name} mid-reveal: ${fmtChecks(rm)}; live ${rm.live}, first-visible ${rm.firstVisible.join('/')} ms after arrival`);
    say(`drawings-${name} after reveal: ${fmtChecks(ra)}; live ${ra.live}; draw p95 ${p95} ms`);
    if (second) { // a second question: the new answer clears the first and brings its own card
      await js(`fire('marks-clear'); fire('state',{mode:'speaking'}); 0`); await wait(400);
      const s2 = playAnswer(second, screens);
      await drawTimer(js);
      await js(`${s2.js} 0`); await wait(s2.total + 2200);
      await js(`fire('marks-settle'); fire('state',{mode:'idle'})`); await wait(700);
      await settle(win); fs.writeFileSync(out(`drawings-${name}-2.png`), (await win.webContents.capturePage()).toPNG());
      say(`drawings-${name} second turn (bars): ${fmtChecks(await sceneChecks(js))}; draw p95 ${await drawP95(js)} ms`);
    }
  }
}
