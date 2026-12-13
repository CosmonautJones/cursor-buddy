// Renders Cursor Buddy's dark-mode-native hero showcase (docs/img/hero-showcase.png) at 2x Retina DPI
// using Buddy's real overlay renderer (theme, motion, faces, layout, marks, overlay).
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { StreamParser, numberSteps } = require('../src/prompt');

app.commandLine.appendSwitch('force-device-scale-factor', '2');

const W = 1360, H = 760;
const ROOT = path.join(__dirname, '..');
const OUT_HERO = path.join(ROOT, 'docs', 'img', 'hero-showcase.png');

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; width: ${W}px; height: ${H}px; overflow: hidden;
    font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
    background: radial-gradient(1200px 620px at 18% 0%, #162033 0%, #0b0f17 65%, #090c12 100%);
    color: #e6edf3;
  }
  .frame {
    position: absolute; inset: 0;
    border: 1px solid rgba(148, 163, 184, 0.2);
    border-radius: 16px;
    overflow: hidden;
    display: flex; flex-direction: column;
  }
  .topbar {
    height: 54px; padding: 0 22px;
    background: rgba(15, 23, 36, 0.94);
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
    display: flex; align-items: center; justify-content: space-between;
  }
  .ptt { display: flex; align-items: center; gap: 10px; font-size: 13.5px; color: #cbd5e1; }
  .kbd {
    display: inline-flex; align-items: center; gap: 5px;
    background: rgba(56, 189, 248, 0.15);
    border: 1px solid rgba(56, 189, 248, 0.45);
    color: #7dd3fc; font-weight: 600; font-size: 12px;
    padding: 3px 10px; border-radius: 7px; letter-spacing: 0.2px;
  }
  .bars { display: inline-flex; align-items: center; gap: 2.5px; height: 14px; margin: 0 2px; }
  .bars span { width: 2.5px; border-radius: 2px; background: #38bdf8; }
  .ask { color: #f8fafc; font-weight: 500; }
  .pills { display: flex; gap: 8px; }
  .pill {
    font-size: 11.5px; color: #94a3b8;
    background: rgba(30, 41, 59, 0.65);
    border: 1px solid rgba(148, 163, 184, 0.16);
    padding: 4px 10px; border-radius: 999px;
  }
  .pill b { color: #e2e8f0; font-weight: 600; }

  .ide {
    flex: 1; margin: 16px 20px 18px;
    background: #11151d;
    border: 1px solid rgba(148, 163, 184, 0.15);
    border-radius: 12px;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
    display: flex; flex-direction: column; overflow: hidden;
    position: relative;
  }
  .ide-tabs {
    height: 36px; background: #0c0f16;
    border-bottom: 1px solid rgba(148, 163, 184, 0.11);
    display: flex; align-items: center; padding: 0 14px; gap: 6px;
    font-size: 12px; color: #64748b;
  }
  .tab {
    display: flex; align-items: center; gap: 7px;
    padding: 6px 13px; border-radius: 7px 7px 0 0;
    color: #e2e8f0; background: #11151d;
    border: 1px solid rgba(148, 163, 184, 0.11); border-bottom: none;
    font-family: "Cascadia Code", Consolas, monospace; font-size: 12px;
  }
  .tab .ts { color: #38bdf8; font-weight: 700; font-size: 11px; }
  .tab-inactive { padding: 6px 12px; font-family: "Cascadia Code", Consolas, monospace; font-size: 12px; color: #64748b; }
  .win-dots { margin-left: auto; display: flex; gap: 7px; }
  .win-dots i { width: 10px; height: 10px; border-radius: 50%; background: rgba(148, 163, 184, 0.22); display: block; }

  /* Single continuous dark editor canvas so Buddy's right-side brace & diagram card have generous quiet space */
  .editor {
    flex: 1;
    padding: 20px 0 16px;
    font-family: "Cascadia Code", "JetBrains Mono", Consolas, monospace;
    font-size: 13.5px; line-height: 26px;
  }
  .ln { display: flex; padding: 0; width: fit-content; }
  .ln i {
    font-style: normal; width: 46px; text-align: right; padding-right: 16px;
    color: #475569; user-select: none; flex: none;
  }
  .ln code { font-family: inherit; white-space: pre; color: #d4dbe5; }
  .kw { color: #ff7b72; }
  .fn { color: #d2a8ff; }
  .ty { color: #79c0ff; }
  .st { color: #a5d6ff; }
  .nu { color: #79c0ff; }
  .cm { color: #6e7681; }

  /* Bottom-right compact test failure card circled by the user in orange ink */
  .term-box {
    position: absolute; right: 26px; bottom: 22px; width: 470px;
    background: rgba(12, 15, 22, 0.92);
    border: 1px solid rgba(148, 163, 184, 0.14);
    border-radius: 10px;
    padding: 12px 16px;
    font-family: "Cascadia Code", Consolas, monospace;
    font-size: 11.8px; line-height: 19px; color: #64748b;
  }
  .term-head {
    display: flex; justify-content: space-between;
    font-size: 10.5px; letter-spacing: 0.6px; text-transform: uppercase; color: #64748b; margin-bottom: 5px;
  }
  .term-head span.ink-tag { color: #fb923c; text-transform: none; letter-spacing: 0; font-family: "Segoe UI", sans-serif; font-size: 11px; }
  .term-err { color: #f87171; }
  .term-dim { color: #64748b; }

  svg.user-ink { position: fixed; inset: 0; pointer-events: none; z-index: 5; }
  canvas#c { position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 10; pointer-events: none; }
</style></head>
<body>
  <div class="frame">
    <div class="topbar">
      <div class="ptt">
        <span class="kbd">Hold Ctrl + Alt</span>
        <span class="bars"><span style="height:6px"></span><span style="height:13px"></span><span style="height:10px"></span><span style="height:14px"></span><span style="height:7px"></span></span>
        <span class="ask">“Why is this test failing when submitOrder retries?”</span>
      </div>
      <div class="pills">
        <span class="pill"><b>Local WebGPU</b> Whisper + Kokoro</span>
        <span class="pill"><b>$0 API keys</b> Uses ChatGPT sign-in</span>
      </div>
    </div>

    <div class="ide">
      <div class="ide-tabs">
        <div class="tab"><span class="ts">TS</span> src/checkout/submitOrder.ts</div>
        <div class="tab-inactive">src/checkout/submitOrder.test.ts</div>
        <div class="win-dots"><i></i><i></i><i></i></div>
      </div>
      <div class="editor">
        <div class="ln"><i>1</i><code><span class="kw">import</span> { chargeCard, Receipt } <span class="kw">from</span> <span class="st">'./payments'</span>;</code></div>
        <div class="ln"><i>2</i><code><span class="kw">import</span> { backoffMs, sleep } <span class="kw">from</span> <span class="st">'./retry'</span>;</code></div>
        <div class="ln"><i>3</i><code></code></div>
        <div class="ln"><i>4</i><code><span class="kw">export async function</span> <span class="fn">submitOrder</span>(cart: <span class="ty">Cart</span>, attempt = <span class="nu">1</span>) {</code></div>
        <div class="ln"><i>5</i><code>  <span class="kw">try</span> {</code></div>
        <div class="ln"><i id="l6">6</i><code id="c6">    <span class="kw">return await</span> <span class="fn">chargeCard</span>(cart.id, cart.totalCents);</code></div>
        <div class="ln"><i id="l7">7</i><code id="c7">  } <span class="kw">catch</span> (err) {</code></div>
        <div class="ln"><i id="l8">8</i><code id="c8">    <span class="kw">if</span> (attempt &gt;= <span class="nu">3</span> || !err.retryable) <span class="kw">throw</span> err;</code></div>
        <div class="ln"><i id="l9">9</i><code id="c9">    <span class="kw">await</span> <span class="fn">sleep</span>(<span class="fn">backoffMs</span>(attempt));</code></div>
        <div class="ln"><i id="l10">10</i><code id="c10">    <span class="kw">await</span> <span class="fn">submitOrder</span>(cart, attempt + <span class="nu">1</span>);</code></div>
        <div class="ln"><i id="l11">11</i><code id="c11">  }</code></div>
        <div class="ln"><i>12</i><code>}</code></div>
        <div class="ln"><i>13</i><code></code></div>
        <div class="ln"><i>14</i><code><span class="kw">export async function</span> <span class="fn">handleCheckout</span>(cart: <span class="ty">Cart</span>) {</code></div>
        <div class="ln"><i>15</i><code>  <span class="kw">const</span> receipt = <span class="kw">await</span> <span class="fn">submitOrder</span>(cart);</code></div>
        <div class="ln"><i>16</i><code>  <span class="kw">return</span> { ok: <span class="nu">true</span>, receiptId: receipt.id };</code></div>
        <div class="ln"><i>17</i><code>}</code></div>
      </div>

      <div class="term-box" id="term">
        <div class="term-head"><span>vitest · submitOrder.test.ts</span><span class="ink-tag">✎ your orange ink</span></div>
        <div class="term-dim">✓ returns receipt on first-attempt 200 (12 ms)</div>
        <div class="term-err" id="err-line">✗ retries transient 503 and returns receipt</div>
        <div class="term-dim">  TypeError: Cannot read properties of undefined (reading 'id')</div>
      </div>
    </div>
  </div>

  <!-- User's hand-drawn orange ink circling the failing test while holding Ctrl+Alt -->
  <svg class="user-ink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <path id="ink1" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="5" stroke-linecap="round"/>
    <path id="ink2" fill="none" stroke="#fb923c" stroke-width="2.8" stroke-linecap="round"/>
  </svg>

  <canvas id="c"></canvas>
  <script>
    const handlers = {};
    window.buddy = { on: (c, f) => (handlers[c] ||= []).push(f), send() {} };
    window.fire = (c, d) => (handlers[c] || []).forEach(f => f(d));
    // Position the orange user-ink ellipse snugly around the failing test line
    window.addEventListener('DOMContentLoaded', () => {
      const r = document.getElementById('err-line').getBoundingClientRect();
      const x0 = Math.round(r.left - 8), x1 = Math.round(r.left + 328), ym = Math.round(r.top + r.height / 2);
      const d = \`M \${x0} \${ym} C \${x0 + 10} \${ym - 15}, \${x1 - 12} \${ym - 16}, \${x1} \${ym} C \${x1 + 8} \${ym + 14}, \${x0 + 30} \${ym + 15}, \${x0 - 3} \${ym + 2}\`;
      document.getElementById('ink1').setAttribute('d', d);
      document.getElementById('ink2').setAttribute('d', d);
    });
  </script>
  <script src="${path.join(ROOT, 'src/overlay/theme.js').replace(/\\/g, '/')}"></script>
  <script src="${path.join(ROOT, 'src/overlay/motion.js').replace(/\\/g, '/')}"></script>
  <script src="${path.join(ROOT, 'src/overlay/faces.js').replace(/\\/g, '/')}"></script>
  <script src="${path.join(ROOT, 'src/overlay/text.js').replace(/\\/g, '/')}"></script>
  <script src="${path.join(ROOT, 'src/overlay/layout.js').replace(/\\/g, '/')}"></script>
  <script src="${path.join(ROOT, 'src/overlay/marks.js').replace(/\\/g, '/')}"></script>
  <script src="${path.join(ROOT, 'src/overlay/tracer.js').replace(/\\/g, '/')}"></script>
  <script src="${path.join(ROOT, 'src/overlay/ghost.js').replace(/\\/g, '/')}"></script>
  <script src="${path.join(ROOT, 'src/overlay/overlay.js').replace(/\\/g, '/')}"></script>
</body></html>`;

app.whenReady().then(async () => {
  const tmpHtml = path.join(ROOT, 'test-results', 'hero-stage.html');
  fs.mkdirSync(path.dirname(tmpHtml), { recursive: true });
  fs.writeFileSync(tmpHtml, HTML, 'utf8');

  const win = new BrowserWindow({
    width: W, height: H, useContentSize: true, show: false, frame: false, transparent: false,
    backgroundColor: '#0b0f17',
    webPreferences: { contextIsolation: false, backgroundThrottling: false },
  });
  win.setContentSize(W, H);
  await win.loadFile(tmpHtml);
  await new Promise(r => setTimeout(r, 300));

  const bare = await win.webContents.capturePage();
  const resized = bare.resize({ width: W, height: H });
  const { busyGrid } = require('../src/overlay/layout');
  const grid = busyGrid(resized.toBitmap(), W, H, { cell: 16, bgra: true });

  // Exact DOM bounds:
  // - hl: line 10 ("await submitOrder(cart, attempt + 1);")
  // - brace: lines 7..11 (the catch block, with tight width around lines 7..11 so Buddy picks the right-side '}' brace!)
  const geom = await win.webContents.executeJavaScript(`(() => {
    const lineRect = id => {
      const el = document.getElementById(id);
      const text = el.textContent, lead = text.match(/^\\s*/)[0].length;
      const r = el.getBoundingClientRect(), cw = r.width / Math.max(1, text.length);
      return { x1: Math.round(r.left + lead * cw), y1: Math.round(r.top + 2), x2: Math.round(r.right + 4), y2: Math.round(r.bottom - 2) };
    };
    const hl = lineRect('c10');
    const rows = ['c7', 'c8', 'c9', 'c10', 'c11'].map(lineRect);
    const brace = {
      x1: Math.min(...rows.map(r => r.x1)) - 4,
      y1: rows[0].y1 - 4,
      x2: Math.max(...rows.map(r => r.x2)) + 6,
      y2: rows[rows.length - 1].y2 + 4,
    };
    return { hl, brace };
  })()`);

  // Note: "Retry" appears in both the brace label ("Retry drops return") and the sketch node ("Retry"),
  // so Buddy automatically links the right-side brace '}' to the sketch card with a dotted leader!
  const answer = [
    `[HIGHLIGHT:${geom.hl.x1 - 4},${geom.hl.y1},${geom.hl.x2 + 4},${geom.hl.y2}:screen1] Line 10 awaits the retry without returning it.`,
    `[BOX:${geom.brace.x1},${geom.brace.y1},${geom.brace.x2},${geom.brace.y2}:Retry drops return:screen1:brace warn]`,
    `[SKETCH:How submitOrder runs|chargeCard->OK?|OK?->Receipt:200 ok|OK?->Retry:503 no|Retry->chargeCard:up to 3x warn|Receipt:ok]`,
    `Add return on line 10 so callers receive the Receipt.`
  ].join(' ');

  const parser = new StreamParser();
  const segs = numberSteps([...parser.push(answer), ...parser.end()]);
  const marks = [];
  segs.forEach((s, si) => s.marks.forEach((m, order) => {
    marks.push({ ...m, ...(m.kind === 'sketch' ? { anchorX: 980, anchorY: 260 } : {}), seg: si + 1, order, segMs: 600 });
  }));

  // Place Buddy pointing cleanly below/beside the code so neither the pointer nor caption covers code lines!
  await win.webContents.executeJavaScript(`
    fire('space', ${JSON.stringify(grid)});
    fire('settings', { captions: true, alwaysShow: true, access: 'auto', mode: 'buddy', badge: '', motion: 'full', buddyStyle: 'cursor', boardVisible: false });
    fire('cursor', { x: 860, y: 430 });
    fire('state', { mode: 'speaking', acting: false, awaiting: false, teaching: false, agents: 0 });
    fire('point', { x: ${geom.hl.x1 - 10}, y: ${Math.round((geom.hl.y1 + geom.hl.y2) / 2)} });
    ${marks.map(m => `fire('mark', ${JSON.stringify(m)});`).join('\n')}
    setTimeout(() => {
      // Glide Buddy back to quiet space after pointing so the speaking face + synced caption read cleanly
      fire('point-clear');
      fire('cursor', { x: 600, y: 475 });
      fire('caption', { role: 'buddy', text: 'Line 10 awaits the recursive retry,', append: false });
      setTimeout(() => fire('caption', { role: 'buddy', text: 'add return before await so handleCheckout gets the Receipt.', append: true }), 120);
    }, 900);
  `);

  await new Promise(r => setTimeout(r, 2700));
  await win.webContents.executeJavaScript(`fire('marks-settle'); new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  await new Promise(r => setTimeout(r, 450));

  const overlaps = await win.webContents.executeJavaScript('buddyLayout.countOverlaps(buddyLabels())');
  console.log('Hero label overlaps:', overlaps);

  const finalImg = await win.webContents.capturePage();
  fs.mkdirSync(path.dirname(OUT_HERO), { recursive: true });
  fs.writeFileSync(OUT_HERO, finalImg.toPNG());
  app.exit(0);
}).catch(err => {
  console.error(err);
  app.exit(1);
});
