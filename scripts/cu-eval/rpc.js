// A bare `codex app-server` JSON-RPC client for the computer-use evaluation (separate from the chat brain).
// Every notification and server request is appended to `logFile`; server requests go to onRequest(msg),
// whose return value (or thrown error) is the reply. Env is stripped of API keys as in src/codex.js.
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const fs = require('node:fs');

// TOML inline value for `-c key=value` (strings, numbers, booleans, arrays, tables).
function toml(v) {
  if (Array.isArray(v)) return `[${v.map(toml).join(', ')}]`;
  if (v && typeof v === 'object') return `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)} = ${toml(x)}`).join(', ')} }`;
  return JSON.stringify(v);
}

function startServer({ exe, config, cwd, logFile, onRequest = () => { throw new Error('refused'); } }) {
  const args = ['app-server', '--stdio'];
  for (const [k, v] of Object.entries(config)) args.push('-c', `${k}=${toml(v)}`);
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(OPENAI_API_KEY|CODEX_API_KEY|OPENAI_BASE_URL)$/i.test(k)) delete env[k];
  const child = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const t0 = Date.now();
  const log = (dir, msg) => fs.appendFileSync(logFile, JSON.stringify({ t: Date.now() - t0, dir, msg }) + '\n');
  const pending = new Map(), listeners = new Set();
  let nextId = 1, stderr = '';
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
  child.stdin.on('error', () => {});
  const send = msg => child.stdin.write(JSON.stringify(msg) + '\n');
  createInterface({ input: child.stdout }).on('line', async line => {
    let msg; try { msg = JSON.parse(line); } catch { return; }
    if (msg.id != null && msg.method) {
      log('server-request', msg);
      let reply;
      try { reply = { id: msg.id, result: await onRequest(msg) }; } catch (err) { reply = { id: msg.id, error: { code: -32601, message: err.message } }; }
      log('reply', reply); send(reply);
      return;
    }
    if (msg.id != null && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id); clearTimeout(p.timer);
      log('response', msg);
      msg.error ? p.reject(new Error(msg.error.message || 'error')) : p.resolve(msg.result);
      return;
    }
    if (!/delta$/i.test(msg.method || '')) log('notification', msg);
    for (const l of listeners) l(msg);
  });
  const request = (method, params, ms = 60_000) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, ms);
    pending.set(id, { resolve, reject, timer });
    log('request', { id, method, params: method === 'turn/start' ? { ...params, input: params.input.map(i => i.type === 'image' ? { type: 'image', url: `<${i.url.length} chars>` } : i) } : params });
    send({ id, method, params });
  });
  return {
    child, request, send, on: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    get stderr() { return stderr; },
    async init() {
      await request('initialize', { clientInfo: { name: 'cursor_buddy_cu_eval', title: 'Cursor Buddy CU eval', version: '0.1.0' }, capabilities: { experimentalApi: true } }, 120_000);
      send({ method: 'initialized' });
      const acct = await request('account/read', { refreshToken: false });
      if (acct.account?.type !== 'chatgpt') throw new Error('not signed in with ChatGPT');
    },
    stop() { try { child.kill(); } catch {} },
  };
}

module.exports = { startServer, toml };
