// Mouse and keyboard injection through the persistent PowerShell SendInput helper (src/input/helper.ps1).
// Started lazily on the first command, one command in flight at a time (5 s timeout each), killed after
// 60 s idle or on stop(), respawned once if it crashes. Coordinates are physical screen pixels.
const path = require('node:path');
const { spawn } = require('node:child_process');

const HELPER = path.join(__dirname, 'input', 'helper.ps1').replace('app.asar', 'app.asar.unpacked');

function createInput({ log = () => {}, timeoutMs = 5000, idleMs = 60_000, helper = HELPER } = {}) {
  let proc = null, ready = null, waiter = null, idleTimer = null, crashes = 0, chain = Promise.resolve();

  function start() {
    if (ready) return ready;
    if (crashes > 1) return Promise.reject(new Error('input helper keeps crashing'));
    const t0 = Date.now();
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper], { windowsHide: true });
    proc = p;
    let buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let msg; try { msg = JSON.parse(line); } catch { log(`input helper: ${line}`); continue; }
        const w = waiter; waiter = null; w?.(msg);
      }
    });
    p.stderr.on('data', d => log(`input helper stderr: ${String(d).trim()}`));
    p.stdin.on('error', () => {});
    const gone = why => {
      if (proc !== p) return;
      proc = null; ready = null;
      const w = waiter; waiter = null; w?.({ ok: false, error: `input helper ${why}` });
    };
    p.on('error', err => { crashes++; gone(`failed: ${err.message}`); });
    p.on('exit', code => { if (proc === p) { crashes++; log(`input helper exited (${code})`); } gone(`exited (${code})`); });
    ready = new Promise((resolve, reject) => {
      const t = setTimeout(() => { reject(new Error('input helper did not start')); kill(); }, 15_000);
      waiter = msg => { clearTimeout(t); if (msg.ready) { log(`input helper ready in ${Date.now() - t0}ms`); resolve(); } else reject(new Error(msg.error || 'input helper failed')); };
    });
    ready.catch(() => {});
    return ready;
  }

  function kill() {
    clearTimeout(idleTimer);
    const p = proc; proc = null; ready = null;
    if (p) { try { p.stdin.end(); p.kill(); } catch {} }
  }

  async function run(cmd, ms = timeoutMs) {
    await start();
    const p = proc;
    const reply = await new Promise(resolve => {
      const t = setTimeout(() => { if (proc === p) waiter = null; resolve({ ok: false, error: `input helper timed out on ${cmd.op}` }); kill(); }, ms);
      waiter = msg => { clearTimeout(t); resolve(msg); };
      p.stdin.write(JSON.stringify(cmd) + '\n');
    });
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { log('input helper idle, stopping'); kill(); }, idleMs);
    if (reply.ok === false) throw new Error(reply.error || `${cmd.op} failed`);
    return reply;
  }

  // Commands queue up behind each other; a failed one doesn't block the next.
  const send = (cmd, ms) => { const r = chain.then(() => run(cmd, ms)); chain = r.catch(() => {}); return r; };

  return {
    send,
    click: ({ x, y, button = 'left', count = 1 }) => send({ op: 'click', x, y, button, count }),
    type: text => send({ op: 'type', text }),
    keys: vks => send({ op: 'keys', vks }),
    scroll: ({ x, y, delta }) => send({ op: 'scroll', x, y, delta }),
    drag: ({ x1, y1, x2, y2 }) => send({ op: 'drag', x1, y1, x2, y2 }),
    fg: () => send({ op: 'fg' }).then(r => r.hwnd),
    // The foreground window's process and title (read only, SPEC §11.2): {exe, title, pid}, or {exe:'', title:''}
    // on any error or after ms (the helper's own start may take longer; the op still finishes in the background).
    app: (ms = 300) => Promise.race([send({ op: 'app' }).then(({ exe, title, pid }) => ({ exe: String(exe || ''), title: String(title || ''), pid })), new Promise(r => setTimeout(r, ms))])
      .then(r => r || { exe: '', title: '' }, () => ({ exe: '', title: '' })),
    // The focused element per UI Automation: {controlType, isPassword, name}. Its own timeout counts from
    // after the helper is up; a timeout restarts the helper.
    focus: (ms = 1000) => send({ op: 'focus' }, ms).then(({ controlType, isPassword, name }) => ({ controlType, isPassword: !!isPassword, name })),
    stop: kill,
    get running() { return !!proc; },
  };
}

// Pastes `text` into the focused field: saves the clipboard (every type of every item, read into memory),
// writes the text, presses Ctrl+V through `keys` (input.keys) and restores the clipboard restoreMs later, unless
// something else changed it meanwhile. clipboard and ClipboardItem are Electron's (the async, W3C-style API).
// Resolves after the restore.
const winText = text => (process.platform === 'win32' ? text.replace(/\r?\n/g, '\r\n') : text);
async function pasteText({ clipboard, ClipboardItem, keys, text, restoreMs = 500 }) {
  const saved = [];
  for (const item of await clipboard.read().catch(() => [])) {
    const data = {};
    for (const type of item.types) { try { data[type] = await item.getType(type); } catch {} } // a type that can't be read is left out
    if (Object.keys(data).length) saved.push(new ClipboardItem(data));
  }
  const ours = winText(text);
  await clipboard.writeText(ours);
  try { await keys([0x11, 0x56]); } // Ctrl+V
  finally {
    await new Promise(r => setTimeout(r, restoreMs));
    if ((await clipboard.readText().catch(() => '')) === ours) { if (saved.length) await clipboard.write(saved).catch(() => clipboard.clear()); else clipboard.clear(); }
  }
}

module.exports = { createInput, pasteText, winText, HELPER };
