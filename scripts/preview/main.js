// Renders sample annotations + a sketch over the synthetic screenshot -> test-results/marks-preview.png,
// numbered steps with pins, a spotlight and a sketch beside marks (marks-steps-preview.png), user ink next to Buddy's marks
// (ink-preview.png, plus ink-composite.png: what the model gets), the teach-mode step tracker above the captions (teach-preview.png), then the transient buddy hidden while idle (buddy-hidden-preview.png) and the captions bubble (captions-preview.png).
const { app, BrowserWindow, nativeImage } = require('electron');
const path = require('node:path'), fs = require('node:fs');
const { parseTag, StreamParser, numberSteps, buildUserText } = require('../../src/prompt');
const { inkThumbnail } = require('../../src/ink');
async function logOverlaps(win, name) {
  const n = await win.webContents.executeJavaScript('buddyLayout.countOverlaps(buddyLabels())');
  console.log(`${name} label overlaps: ${n}`);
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
  const groups = { states: [buddyStates], levels: [levelScenes], v05: [v05Scenes] }[process.env.BUDDY_PREVIEW] || all;
  for (const group of groups) {
    const win = fresh();
    try { await group(win); } finally { win.destroy(); }
  }
  console.log('preview done');
  app.exit(0);
});

async function marksScenes(win) {
  await win.loadFile(path.join(__dirname, 'preview.html'));
  const tags = ['[CIRCLE:120,330,34:Work order:screen1]', '[ARROW:420,120,250,330:open this:screen1]', '[BOX:60,290,940,380:screen1]',
    '[HIGHLIGHT:60,420,600,450:screen1]', '[UNDERLINE:60,520,400,520:screen1]', '[SKETCH:Work order flow|Open->In progress:assign|In progress->Done:verify|Open->Cancelled]'];
  const marks = tags.map(parseTag).map(m => (m.kind === 'sketch' ? { ...m, anchorX: 470, anchorY: 90 } : m)); // the sketch anchor is the cursor, as in main
  await win.webContents.executeJavaScript(`fire('cursor',{x:470,y:90}); fire('state',{mode:'speaking'}); fire('point',{x:150,y:300,label:'WO-1042'}); ${marks.map(m => `fire('mark', ${JSON.stringify(m)});`).join('')}`);
  await new Promise(r => setTimeout(r, 3500));
  await capture(win, 'marks-preview.png');
  await logOverlaps(win, 'marks-preview');

  // Numbered steps: four POINTs in one sentence (the buddy flies to the first, the rest become pins),
  // then a circle, a spotlight and a sketch beside the cursor, all parsed from a raw answer.
  await win.loadFile(path.join(__dirname, 'preview.html'));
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
      fire('caption',{role:'buddy',text:${JSON.stringify('Agent finished fix failing tests in D:\\code\\some-really-long-project-name\\packages\\frontend. Two tests were fixed and one was skipped because it needs a running database, so I left a note in the handoff about setting one up for the next run.')}});`, 1500],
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
  await win.webContents.executeJavaScript(`fire('settings',{access:'plan',mode:'buddy',badge:'B'}); fire('cursor',{x:330,y:300}); fire('state',{mode:'speaking'});
    fire('caption',{role:'buddy',text:"Here's my plan: three steps to show only open orders."});
    fire('plan-pending', ${JSON.stringify({ title: plan.title, steps: plan.steps })});`);
  await new Promise(r => setTimeout(r, 2500));
  await capture(win, 'plan-preview.png');
  const [planRect, capRect] = await win.webContents.executeJavaScript('[window.buddyPlanRect, window.buddyCaptionRect]');
  const hit = planRect && capRect && planRect.x < capRect.x + capRect.w && capRect.x < planRect.x + planRect.w && planRect.y < capRect.y + capRect.h && capRect.y < planRect.y + planRect.h;
  console.log(`plan-preview plan ${JSON.stringify(planRect)} caption ${JSON.stringify(capRect)} overlap: ${!!hit}`);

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
}

async function boardScenes(win) {
  // Agent strip by the buddy: two running and one done (any mode), Dev mode with only finished tasks, the
  // ASCII buddy, and a caption under it; cropped side by side over the light fixture and a dark strip.
  const strips = [
    ['running', { access: 'ask', mode: 'buddy', badge: 'B', boardVisible: false }, { running: 2, queued: 0, done: 1, failed: 0 }, 'cursor', ''],
    ['dev, all finished', { access: 'plan', mode: 'dev', badge: 'D', boardVisible: true }, { running: 0, queued: 0, done: 2, failed: 1 }, 'cursor', ''],
    ['queued, ascii', { access: 'auto', mode: 'dev', badge: 'D', boardVisible: true }, { running: 3, queued: 1, done: 0, failed: 0 }, 'ascii', ''],
    ['with caption', { access: 'ask', mode: 'dev', badge: 'D', boardVisible: true }, { running: 1, queued: 0, done: 1, failed: 0 }, 'cursor', 'Agent finished fix tests. Two tests were fixed.'],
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
