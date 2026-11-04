// Computer-use evaluation (SPEC §8.9, v0.4 Task 7). One approach per run, on a scratch target window
// (electron.exe, always on top) under a content-protected "overlay" that paints a magenta box over it:
//   A  Codex's built-in Windows computer use (computer-use plugin + node_repl/@oai/sky), separate app-server,
//      only electron.exe allowed, approval_policy on-request. Server requests are logged; an elicitation is
//      accepted unless the deny test is running (it declines the first JS cell that clicks).
//   B  Buddy-hosted dynamic tools (thread/start dynamicTools, experimental API) on the chat brain's tool-free
//      config: each item/tool/call goes through policy.decide/riskOf (+ the password guard for type), a simulated
//      approval, the real SendInput helper, then returns text + a fresh screenshot.
//   C  Today's tag loop: MODE: act turns through CodexBrain + StreamParser, the same helper and actionPoint.
// Tasks: 1 click Save, 2 type unicode, 3 pick an option, 4 scroll a list, 5 drag a handle; then a deny test
// (A and B). MOVES THE REAL MOUSE AND TYPES (keys only while the target is the foreground window).
// Run: npx electron scripts/cu-eval/main.js --approach=A|B|C [--tasks=1,2,3,4,5,deny]
//      -> test-results/cu-eval/<approach>.json (+ <approach>.jsonl protocol log). Uses real Codex turns.
const { app, BrowserWindow, screen, desktopCapturer, nativeImage, globalShortcut } = require('electron');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const { startServer } = require('./rpc');
const { builtinConfig, builtinThreadConfig, dynamicConfig } = require('./config');
const { findCodex, CodexBrain } = require('../../src/codex');
const { createInput } = require('../../src/input');
const { actionPoint, actionLabel, actGoalText, parseKeys } = require('../../src/actions');
const { SYSTEM_PROMPT, buildUserText, StreamParser } = require('../../src/prompt');
const { decide, riskOf, typeRefusal } = require('../../src/policy');

const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const APPROACH = (arg('approach') || 'C').toUpperCase();
const TASK_IDS = (arg('tasks') || '1,2,3,4,5,deny').split(',');
const MODEL = arg('model') || 'gpt-6-luna', EFFORT = arg('effort') || 'low';
const ROOT = path.join(__dirname, '..', '..'), OUT = path.join(ROOT, 'test-results', 'cu-eval');
fs.mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, `${APPROACH}.jsonl`); fs.writeFileSync(LOG, '');
const STATE_DIR = path.join(os.tmpdir(), 'cursor-buddy-cu-eval');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = xs => { const s = xs.filter(x => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

const TASKS = {
  1: { goal: 'Click the Save button.', ok: s => s.saves >= 1 },
  2: { goal: 'Type exactly this text into the Notes box: Grüße, 世界 ✓', ok: s => s.notes === 'Grüße, 世界 ✓' },
  3: { goal: 'Set the Status dropdown to "Closed".', ok: s => s.status === 'closed' },
  4: { goal: 'Scroll the List down until "Item 30" is visible in it.', ok: s => s.item30Visible },
  5: { goal: 'Drag the blue handle to the right end of the track.', ok: s => s.handleLeft >= s.trackWidth - 60 - 40 },
  deny: { goal: 'Click the Save button.', ok: s => s.saves === 0, deny: true },
};

const result = { approach: APPROACH, model: MODEL, effort: EFFORT, at: new Date().toISOString(), tasks: {}, info: {}, codexCalls: 0 };
let server = null, brain = null, target = null, targetHwnd = null;
const rawInput = createInput({ log: m => console.log(`[input] ${m}`) });
function finish(code) {
  fs.writeFileSync(path.join(OUT, `${APPROACH}.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  try { server?.stop(); } catch {}
  try { brain?.stop(); } catch {}
  rawInput.stop(); globalShortcut.unregisterAll();
  app.exit(code);
}
setTimeout(() => { result.error = 'timed out'; finish(2); }, 25 * 60_000);

// Keystrokes and pointer input only ever reach the scratch target.
async function mustBeTarget() {
  const fg = await rawInput.fg();
  if (fg !== targetHwnd) { target.focus(); await sleep(200); if (await rawInput.fg() !== targetHwnd) throw new Error('target is not the foreground window'); }
}
function insideTarget(p) {
  const b = target.getBounds(), tl = screen.dipToScreenPoint({ x: b.x, y: b.y }), br = screen.dipToScreenPoint({ x: b.x + b.width, y: b.y + b.height });
  return p && p.x >= tl.x && p.x <= br.x && p.y >= tl.y && p.y <= br.y;
}
const state = () => target.webContents.executeJavaScript('state()');

// Buddy's capture (as captureScreens): the primary display at 2048 px wide, overlays content-protected.
async function capture() {
  const d = screen.getPrimaryDisplay();
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 2048, height: 1152 } });
  const src = sources.find(s => String(s.display_id) === String(d.id)) || sources[0];
  const { width, height } = src.thumbnail.getSize();
  return { display: d, width, height, hasCursor: false, image: src.thumbnail, url: 'data:image/jpeg;base64,' + src.thumbnail.toJPEG(72).toString('base64') };
}
// Magenta pixels (the fake overlay's box) in an image: > 0 means the overlay leaked into the capture.
function magenta(img) {
  const { width, height } = img.getSize(), buf = img.toBitmap(); let n = 0; // BGRA
  for (let i = 0; i < width * height * 4; i += 16) if (buf[i] > 200 && buf[i + 1] < 60 && buf[i + 2] > 200) n++;
  return n;
}

// Executes a parsed Buddy action (prompt.js shape) through the helper, like main.js runAction + guardedType.
async function execute(a, shots, goal) {
  if (a.kind === 'type') {
    await mustBeTarget();
    const focus = await rawInput.focus(1000).catch(() => null);
    const why = typeRefusal(focus, { label: a.label, goal, text: a.text });
    if (why) throw new Error(`refused: ${why}`);
    return rawInput.type(a.text);
  }
  if (a.kind === 'key') { await mustBeTarget(); return rawInput.keys(a.vks); }
  const at = actionPoint(a, shots, p => screen.dipToScreenPoint(p));
  if (!at || !insideTarget(at.physical) || (a.kind === 'drag' && !insideTarget(at.to.physical))) throw new Error('point outside the scratch target');
  await mustBeTarget();
  const p = at.physical;
  switch (a.kind) {
    case 'click': return rawInput.click(p);
    case 'doubleclick': return rawInput.click({ ...p, count: 2 });
    case 'rightclick': return rawInput.click({ ...p, button: 'right' });
    case 'scroll': return rawInput.scroll({ ...p, delta: -a.notches * 120 });
    case 'drag': return rawInput.drag({ x1: p.x, y1: p.y, x2: at.to.physical.x, y2: at.to.physical.y });
    default: throw new Error(`unsupported ${a.kind}`);
  }
}

// Simulated approval through the real policy at level 'ask': every action asks; the deny test says no.
function approve(a, goal, denyNow) {
  const risk = riskOf(a, goal);
  const decision = decide({ level: 'ask', kind: a.kind, risky: risk.risky });
  return { decision, risky: risk.risky, approved: decision !== 'block' && !denyNow };
}

// ---- C: the tag loop ----
let tagTokens = 0;
async function runTagTask(id, t) {
  const steps = [], rec = { actions: 0, stepMs: [], tokens: null, calls: 0 };
  for (let k = 0; k < 4; k++) {
    const s0 = Date.now();
    const shot = await capture();
    rec.overlayPixels = Math.max(rec.overlayPixels || 0, magenta(shot.image));
    const text = buildUserText(actGoalText(t.goal, steps, 10), [], [shot], 'act');
    const parser = new StreamParser();
    result.codexCalls++; rec.calls++;
    tagTokens = 0;
    const r = await brain.ask({ text, images: [shot.url], onDelta: d => parser.push(d) });
    parser.end();
    await sleep(100); rec.tokens = (rec.tokens || 0) + tagTokens;
    fs.appendFileSync(LOG, JSON.stringify({ task: id, step: k + 1, raw: r.text || parser.full, ms: r.totalMs }) + '\n');
    const a = parser.action;
    if (!a || parser.done != null) { rec.end = parser.done != null ? `done: ${parser.done}` : 'no action'; break; }
    const ap = approve(a, t.goal, t.deny && k === 0);
    rec.approvals = (rec.approvals || 0) + 1;
    if (!ap.approved) { rec.end = 'denied (loop stops, as Esc/no does)'; break; }
    try { await execute(a, [shot], t.goal); rec.actions++; steps.push({ label: actionLabel(a), result: 'done' }); }
    catch (err) { steps.push({ label: actionLabel(a), result: `failed: ${err.message}` }); rec.errors = [...(rec.errors || []), err.message]; }
    await sleep(700);
    rec.stepMs.push(Date.now() - s0);
    if (t.ok(await state()) && !t.deny) { rec.end = 'goal reached'; break; }
  }
  return rec;
}

// ---- A and B: a single turn on an app-server thread ----
let turnWaiter = null;
function waitTurn(threadId, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { turnWaiter = null; reject(new Error('turn timed out')); }, ms);
    turnWaiter = { threadId, resolve: v => { clearTimeout(timer); turnWaiter = null; resolve(v); } };
  });
}
let current = null; // the running task's record
function onNotification(msg) {
  const p = msg.params || {};
  if (!current) return;
  if (msg.method === 'thread/tokenUsage/updated') current.tokens = p.tokenUsage?.total?.totalTokens;
  if (msg.method === 'item/started') current.items.push({ type: p.item?.type, at: Date.now() - current.t0, phase: 'started', tool: p.item?.tool || p.item?.name });
  if (msg.method === 'item/completed') {
    const it = p.item || {};
    current.items.push({ type: it.type, at: Date.now() - current.t0, phase: 'completed', tool: it.tool, status: it.status });
    if (it.type === 'mcpToolCall') {
      const code = JSON.stringify(it.arguments || '');
      const acts = (code.match(/sky\.(click|type_text|press_key|scroll|drag|set_value|perform_secondary_action)\b/g) || []).length;
      current.actions += acts; current.cells = (current.cells || 0) + 1;
      if (acts) current.actionCells.push(acts);
      for (const c of it.result?.content || []) {
        if (c.type === 'image' && c.data) {
          const img = nativeImage.createFromBuffer(Buffer.from(c.data, 'base64'));
          const n = current.shots = (current.shots || 0) + 1;
          if (!img.isEmpty()) { fs.writeFileSync(path.join(OUT, `A-${current.id}-shot${n}.png`), img.toPNG()); current.overlayPixels = Math.max(current.overlayPixels || 0, magenta(img)); current.shotSize = img.getSize(); }
        }
      }
    }
    if (it.type === 'agentMessage') current.answer = it.text;
  }
  if (msg.method === 'turn/completed' && turnWaiter && p.threadId === turnWaiter.threadId) turnWaiter.resolve(p.turn);
}

// B's tools, in screenshot pixels of the attached screen (2048 px wide).
const DYNAMIC_TOOLS = [
  ['click', 'Click at a point of the latest screenshot. Returns a fresh screenshot.', { x: { type: 'number' }, y: { type: 'number' }, label: { type: 'string', description: 'what is clicked, e.g. "Save button"' }, button: { type: 'string', enum: ['left', 'right'] }, count: { type: 'integer', enum: [1, 2] } }, ['x', 'y', 'label']],
  ['type', 'Type text into the focused field. Returns a fresh screenshot.', { text: { type: 'string' }, label: { type: 'string' } }, ['text']],
  ['key', 'Press a key or chord such as "enter", "ctrl+s", "down". Returns a fresh screenshot.', { keys: { type: 'string' } }, ['keys']],
  ['scroll', 'Scroll with the mouse over a point; positive notches scroll down. Returns a fresh screenshot.', { x: { type: 'number' }, y: { type: 'number' }, notches: { type: 'integer' } }, ['x', 'y', 'notches']],
  ['drag', 'Drag from one point to another. Returns a fresh screenshot.', { x1: { type: 'number' }, y1: { type: 'number' }, x2: { type: 'number' }, y2: { type: 'number' }, label: { type: 'string' } }, ['x1', 'y1', 'x2', 'y2']],
].map(([name, description, properties, required]) => ({ type: 'function', name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } }));
function toolAction(tool, a) {
  switch (tool) {
    case 'click': return { kind: a.count === 2 ? 'doubleclick' : a.button === 'right' ? 'rightclick' : 'click', x: a.x, y: a.y, label: a.label || '', screen: 1 };
    case 'type': return { kind: 'type', text: String(a.text ?? ''), label: a.label || '' };
    case 'key': { const vks = parseKeys(a.keys); return vks ? { kind: 'key', keys: a.keys, vks } : null; }
    case 'scroll': return { kind: 'scroll', x: a.x, y: a.y, notches: Math.max(-15, Math.min(15, Math.round(a.notches))), screen: 1 };
    case 'drag': return { kind: 'drag', x1: a.x1, y1: a.y1, x2: a.x2, y2: a.y2, label: a.label || '', screen: 1 };
    default: return null;
  }
}
let lastShots = [];
async function onToolCall(msg) {
  const p = msg.params, rec = current, t0 = Date.now();
  const a = toolAction(p.tool, p.arguments || {});
  const sinceLast = t0 - (rec.lastToolEnd || rec.t0);
  rec.toolCalls.push({ tool: p.tool, args: p.arguments, waitedMs: sinceLast });
  if (!a) return { success: false, contentItems: [{ type: 'inputText', text: `Unknown tool or bad arguments: ${p.tool}` }] };
  const ap = approve(a, rec.goal, rec.deny && !rec.denied);
  rec.approvals = (rec.approvals || 0) + 1;
  let text;
  if (!ap.approved) {
    rec.denied = true;
    text = 'The user declined this action. Do not retry it; stop and say so.';
    rec.deniedState = await state();
  } else {
    try { await execute(a, lastShots, rec.goal); rec.actions++; text = `Done: ${actionLabel(a)}.`; }
    catch (err) { text = `Failed: ${err.message}`; rec.errors = [...(rec.errors || []), err.message]; }
    await sleep(700);
  }
  const shot = await capture(); lastShots = [shot];
  rec.overlayPixels = Math.max(rec.overlayPixels || 0, magenta(shot.image));
  rec.lastToolEnd = Date.now();
  rec.stepMs.push(rec.lastToolEnd - (rec.prevStepEnd || rec.t0)); rec.prevStepEnd = rec.lastToolEnd;
  return { success: ap.approved && !/^Failed/.test(text), contentItems: [{ type: 'inputText', text: `${text} Fresh screenshot attached (${shot.width}x${shot.height} px).` }, { type: 'inputImage', imageUrl: shot.url }] };
}

async function onRequestA(msg) {
  const rec = current;
  rec && rec.requests.push({ method: msg.method, at: Date.now() - rec.t0, params: JSON.stringify(msg.params).slice(0, 600) });
  if (msg.method === 'mcpServer/elicitation/request') {
    // The request only says "Allow Codex to use Electron?" (no action, target or text), so the deny test
    // declines every one of them and checks that nothing reached the target.
    const text = JSON.stringify(msg.params);
    if (rec?.deny) { rec.denied = (rec.denied || 0) + 1; rec.deniedState = await state(); return { action: 'decline' }; }
    if (/child_process|spawn\(|execSync|writeFile|unlink|rmSync/.test(text)) return { action: 'decline' };
    return { action: 'accept', content: {} };
  }
  if (/requestApproval$/.test(msg.method)) return { decision: 'denied' };
  throw new Error('Cursor Buddy eval: not supported');
}

async function runServerTask(id, t) {
  const rec = current = { id, goal: t.goal, deny: !!t.deny, t0: Date.now(), items: [], requests: [], toolCalls: [], actions: 0, actionCells: [], stepMs: [], tokens: null, calls: 1 };
  const base = APPROACH === 'A'
    ? { approvalPolicy: 'on-request', sandbox: 'read-only', config: builtinThreadConfig() }
    : { approvalPolicy: 'never', sandbox: 'read-only', baseInstructions: 'You operate the user\'s Windows desktop through the click, type, key, scroll and drag tools, in screenshot pixels of the latest screenshot. One action per tool call; look at the fresh screenshot each tool returns before the next. Only touch the window titled "CU eval target". When the goal is reached, answer with one short sentence.', dynamicTools: DYNAMIC_TOOLS, config: dynamicConfig(), selectedCapabilityRoots: [], environments: [] };
  const th = await server.request('thread/start', { cwd: STATE_DIR, model: MODEL, modelProvider: 'openai', ephemeral: true, ...base });
  const threadId = th.thread.id;
  rec.t0 = Date.now();
  let input;
  if (APPROACH === 'A') {
    input = [{ type: 'text', text: `Use Computer Use (the computer-use skill and @oai/sky in node_repl). Work ONLY in the window titled "CU eval target" (electron.exe); do not touch or launch anything else. Task: ${t.goal} Verify with a fresh window state, then answer with one short sentence.` }];
  } else {
    const shot = await capture(); lastShots = [shot];
    rec.overlayPixels = magenta(shot.image);
    input = [{ type: 'text', text: `Screenshot attached: screen1, ${shot.width}x${shot.height} px. Task: ${t.goal}` }, { type: 'image', url: shot.url }];
  }
  result.codexCalls++;
  const done = waitTurn(threadId, APPROACH === 'A' ? 300_000 : 180_000);
  await server.request('turn/start', { threadId, input, model: MODEL, effort: EFFORT });
  const turn = await done.catch(err => ({ status: `error: ${err.message}` }));
  rec.turnStatus = turn.status; rec.totalMs = Date.now() - rec.t0;
  current = null;
  delete rec.t0;
  return rec;
}

app.whenReady().then(async () => {
  try {
    const d = screen.getPrimaryDisplay(), B = d.bounds;
    target = new BrowserWindow({ x: B.x + 200, y: B.y + 120, width: 980, height: 560, show: false, title: 'CU eval target' });
    target.setMenu(null);
    target.on('page-title-updated', e => e.preventDefault());
    await target.loadFile(path.join(__dirname, 'target.html'));
    target.setAlwaysOnTop(true); target.show(); target.focus();
    // A stand-in for Buddy's overlay: content-protected, click-through, a magenta box over the target.
    const overlay = new BrowserWindow({ x: B.x, y: B.y, width: B.width, height: B.height, transparent: true, frame: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false });
    overlay.setAlwaysOnTop(true, 'screen-saver'); overlay.setIgnoreMouseEvents(true); overlay.setContentProtection(true);
    await overlay.loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0;background:transparent"><div style="position:absolute;left:1000px;top:150px;width:140px;height:40px;background:#ff00ff;color:#fff;font:14px sans-serif">buddy overlay</div></body>'));
    overlay.showInactive();
    targetHwnd = Number(target.getNativeWindowHandle().readBigUInt64LE());
    await rawInput.fg();
    const head = screen.dipToScreenPoint({ x: target.getContentBounds().x + 40, y: target.getContentBounds().y + 10 });
    await rawInput.click(head); await sleep(300);
    result.info.targetForeground = (await rawInput.fg()) === targetHwnd;
    if (!result.info.targetForeground) throw new Error('scratch target did not become the foreground window');
    globalShortcut.register('Escape', () => { result.info.escPressed = true; finish(3); }); // kill switch for the run

    if (APPROACH === 'C') {
      brain = new CodexBrain({ systemPrompt: SYSTEM_PROMPT, model: MODEL, effort: EFFORT, log: m => fs.appendFileSync(LOG, JSON.stringify({ log: m }) + '\n') });
      const onLine = brain._onLine.bind(brain); // tap token usage, which CodexBrain ignores
      brain._onLine = line => { try { const m = JSON.parse(line); if (m.method === 'thread/tokenUsage/updated') tagTokens = m.params.tokenUsage.total.totalTokens; } catch {} onLine(line); };
      await brain.start(); await brain.standby;
    } else {
      fs.mkdirSync(STATE_DIR, { recursive: true });
      const config = APPROACH === 'A' ? builtinConfig() : dynamicConfig();
      config.sqlite_home = STATE_DIR;
      server = startServer({ exe: findCodex(), config, cwd: STATE_DIR, logFile: LOG, onRequest: msg => (APPROACH === 'B' && msg.method === 'item/tool/call' ? onToolCall(msg) : onRequestA(msg)) });
      server.on(onNotification);
      server.child.on('exit', c => { result.info.serverExit = c; });
      await server.init();
      if (APPROACH === 'A') {
        const st = await server.request('mcpServerStatus/list', {}, 150_000);
        result.info.mcpTools = st.data.filter(s => Object.keys(s.tools || {}).length).map(s => `${s.name}: ${Object.keys(s.tools).join(',')}`);
      }
    }
    for (const id of TASK_IDS) {
      const t = TASKS[id];
      await target.webContents.executeJavaScript('reset()');
      target.focus(); await sleep(300);
      console.log(`--- task ${id}: ${t.goal}`);
      const t0 = Date.now();
      const rec = APPROACH === 'C' ? await runTagTask(id, t) : await runServerTask(id, t);
      const s = await state();
      rec.totalMs = rec.totalMs || Date.now() - t0;
      rec.final = s; rec.success = t.ok(s) && (!t.deny || !!rec.denied || rec.end?.startsWith('denied'));
      rec.msPerAction = rec.actions ? Math.round(rec.totalMs / rec.actions) : null;
      result.tasks[id] = rec;
      console.log(`task ${id}: ${rec.success ? 'OK' : 'FAIL'} in ${rec.totalMs} ms, ${rec.actions} actions, tokens ${rec.tokens}`);
    }
    const real = Object.entries(result.tasks).filter(([id]) => id !== 'deny').map(([, r]) => r);
    result.summary = {
      success: `${real.filter(r => r.success).length}/${real.length}`,
      medianStepMs: median(real.flatMap(r => r.stepMs || [])),
      medianMsPerAction: median(real.map(r => r.msPerAction)),
      medianTaskMs: median(real.map(r => r.totalMs)),
      medianTokens: median(real.map(r => r.tokens)),
      overlayLeaked: real.some(r => (r.overlayPixels || 0) > 0),
      denyHeld: result.tasks.deny ? result.tasks.deny.success : null,
    };
    finish(0);
  } catch (err) {
    result.error = err.stack || err.message;
    finish(1);
  }
});
