// Codex app-server client. Uses the user's existing `codex login` (ChatGPT plan),
// never an API key. Keeps one warm process and one pre-created "standby" thread so
// a question only pays for generation, not startup.
const { spawn } = require('node:child_process');
const { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir, homedir } = require('node:os');
const { createInterface } = require('node:readline');
const { EventEmitter } = require('node:events');
const { normCatalog, pick } = require('./brains');
const { TARGETS, codexRoot, localCodex } = require('./codex-setup');
const PKG_VERSION = require('../package.json').version;

// Errors carry a code: NOT_INSTALLED, NOT_SIGNED_IN, EXITED or TIMEOUT.
function codexError(code, message) { return Object.assign(new Error(message), { code }); }

// Exponential restart delay: 1, 2, 4, 8, 16 s, then 30 s.
function backoffMs(attempt) { return attempt < 5 ? 1000 * 2 ** attempt : 30_000; }

function candidateExes(dir, arch) {
  const target = TARGETS[arch];
  if (!target) return [join(dir, 'codex.exe')];
  return [
    join(dir, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', `codex-win32-${arch}`, 'vendor', target, 'bin', 'codex.exe'),
    join(dir, 'node_modules', '@openai', `codex-win32-${arch}`, 'vendor', target, 'bin', 'codex.exe'),
    join(dir, 'node_modules', '@openai', 'codex', 'vendor', target, 'bin', 'codex.exe'),
    join(dir, 'codex.exe'),
  ];
}

function findCodex(env = process.env, arch = process.arch) {
  if (env.BUDDY_CODEX_EXE) {
    if (existsSync(env.BUDDY_CODEX_EXE)) return env.BUDDY_CODEX_EXE;
    throw codexError('NOT_INSTALLED', `BUDDY_CODEX_EXE points to a missing file: ${env.BUDDY_CODEX_EXE}`);
  }
  const dirs = (env.PATH || env.Path || '').split(';').filter(Boolean);
  if (env.APPDATA) dirs.push(join(env.APPDATA, 'npm'));
  const arches = arch === 'arm64' ? ['arm64', 'x64'] : [arch];
  for (const a of arches) {
    for (const dir of dirs) {
      for (const exe of candidateExes(dir, a)) if (existsSync(exe)) return exe;
    }
    const own = localCodex(codexRoot(env), a); // downloaded by Buddy's Setup window
    if (own) return own;
  }
  throw codexError('NOT_INSTALLED', 'Codex CLI not found. Download it from Setup, install it (npm i -g @openai/codex), or set BUDDY_CODEX_EXE.');
}

// Per-process overrides: no tools, no MCP, no history. Pure vision chat.
const CODEX_CONFIG = {
  forced_login_method: 'chatgpt', model_provider: 'openai',
  approval_policy: 'never', sandbox_mode: 'read-only', web_search: 'disabled',
  'features.shell_tool': false, 'features.unified_exec': false,
  'features.apply_patch_freeform': false, 'features.code_mode': false,
  'features.multi_agent': false, 'features.multi_agent_v2': false,
  'features.apps': false, 'features.hooks': false, 'features.memory_tool': false,
  'features.skip_host_skill_discovery': true,
  // Measured 2026-11-04 (SPEC §8.9): without these the thread still had code mode's exec and the computer-use REPL.
  'features.plugins': false, 'features.code_mode_host': false, 'features.computer_use': false,
  'features.browser_use': false, 'features.image_generation': false,
  'agents.enabled': false, 'apps._default.enabled': false,
  'plugins._default.enabled': false, mcp_servers: {},
  'skills.include_instructions': false, project_doc_max_bytes: 0,
  'history.persistence': 'none', 'analytics.enabled': false,
};

// app-server has no --ignore-user-config, and `mcp_servers={}` merges into the user's table instead of replacing
// it: every MCP server in ~/.codex/config.toml started on each thread. Switch each one off by name, in the
// thread/start config (measured: a process-level -c, table or dotted, does not stop them).
function userMcpOff(configText) {
  const off = {};
  for (const m of String(configText || '').matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]/gm)) off[m[1] || m[2]] = { enabled: false };
  return off;
}

function readUserConfig(env = process.env) {
  try { return readFileSync(join(env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8'); } catch { return ''; }
}

class CodexBrain extends EventEmitter {
  // stateDir: Codex's sqlite_home and cwd. It must persist: a fresh one makes `initialize` take ~17 s.
  // model/effort/serviceTier: the talk brain until model/list is in, then pick('talk') with model as the user's choice.
  constructor({ systemPrompt, model = 'gpt-6-luna', effort = 'low', serviceTier = 'priority', stateDir = join(tmpdir(), 'cursor-buddy-codex'), turnTimeoutMs = 60_000, log = () => {} }) {
    super();
    Object.assign(this, { systemPrompt, model, effort, serviceTier, stateDir, turnTimeoutMs, log });
    this.wantModel = model; this.fast = serviceTier != null;
    this.child = null; this.pending = new Map(); this.nextId = 1;
    this.ready = null; this.standby = null; this.active = null; this.models = []; this.catalog = [];
    this.memory = '';
  }

  start() {
    if (!this.ready) this.ready = this._boot().catch(err => { this.ready = null; this.stop(); throw err; });
    return this.ready;
  }

  async _boot() {
    const t0 = Date.now();
    const exe = findCodex();
    this.workDir = this.stateDir;
    mkdirSync(this.workDir, { recursive: true });
    sweepOldTempDirs();
    const args = ['app-server', '--stdio'];
    for (const [k, v] of Object.entries(CODEX_CONFIG)) args.push('-c', `${k}=${JSON.stringify(v)}`);
    this.threadConfig = { ...CODEX_CONFIG, mcp_servers: userMcpOff(readUserConfig()) };
    args.push('-c', `sqlite_home=${JSON.stringify(this.workDir)}`);
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^(OPENAI_API_KEY|CODEX_API_KEY|OPENAI_BASE_URL)$/i.test(k)) delete env[k];
    const child = this.child = spawn(exe, args, { cwd: this.workDir, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.log(`codex spawned pid=${child.pid}`);
    child.stderr.on('data', () => {});
    child.stdin.on('error', () => {});
    child.on('exit', code => this._dead(codexError('EXITED', `Codex app-server exited (code ${code}).`), child));
    child.on('error', err => this._dead(Object.assign(err, { code: 'EXITED' }), child));
    createInterface({ input: child.stdout }).on('line', line => this._onLine(line));

    await this.request('initialize', { clientInfo: { name: 'cursor_buddy', title: 'Cursor Buddy', version: PKG_VERSION }, capabilities: { experimentalApi: true } }, 90_000);
    this.send({ method: 'initialized' });
    const acct = await this.request('account/read', { refreshToken: false });
    if (acct.account?.type !== 'chatgpt') throw codexError('NOT_SIGNED_IN', 'Codex is not signed in with ChatGPT. Run `codex login` and pick "Sign in with ChatGPT".');
    const list = await this.request('model/list', { limit: 100 });
    this.catalog = normCatalog(list.data);
    this.models = this.catalog.map(m => m.id);
    this._resolveTalk();
    this.log(`codex ready in ${Date.now() - t0}ms, model=${this.model} effort=${this.effort} tier=${this.serviceTier || 'none'}`);
    this._prepareStandby();
  }

  // child: the process that died (ignored if it is no longer ours). Unexpected deaths emit 'exit'.
  _dead(err, child) {
    if (!this.child || (child && child !== this.child)) return;
    this.child = null; this.ready = null; this.standby = null;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
    if (this.active) { this.active.reject(err); this.active = null; }
    this.log(`codex died: ${err.message}`);
    if (child) this.emit('exit', err);
  }

  send(msg) { this.child?.stdin.write(JSON.stringify(msg) + '\n'); }

  request(method, params, timeoutMs = 30_000) {
    if (!this.child) return Promise.reject(new Error('Codex not running'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(codexError('TIMEOUT', `${method} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }

  _onLine(line) {
    let msg; try { msg = JSON.parse(line); } catch { return; }
    if (msg.id != null && msg.method) { // server asking us for approval/tool: always refuse
      this.send({ id: msg.id, error: { code: -32601, message: 'Cursor Buddy does not run tools.' } });
      return;
    }
    if (msg.id != null && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id); this.pending.delete(msg.id); clearTimeout(p.timer);
      msg.error ? p.reject(new Error(msg.error.message || 'Codex error')) : p.resolve(msg.result);
      return;
    }
    const a = this.active;
    if (!a || msg.params?.threadId !== a.threadId) return;
    if (msg.method === 'item/agentMessage/delta') {
      if (!a.firstDeltaAt) a.firstDeltaAt = Date.now();
      a.messages ||= new Map();
      const id = msg.params.itemId || 'default', prior = a.messages.get(id);
      a.messages.set(id, { text: (prior?.text || '') + msg.params.delta, streamed: true });
      a.text = [...a.messages.values()].map(m => m.text).filter(Boolean).join('\n');
      a.onDelta(msg.params.delta);
    } else if (msg.method === 'item/completed' && msg.params.item?.type === 'agentMessage') {
      a.messages ||= new Map();
      const id = msg.params.item.id || 'default';
      if (!a.messages.get(id)?.streamed) a.messages.set(id, { text: msg.params.item.text || '' });
      a.text = [...a.messages.values()].map(m => m.text).filter(Boolean).join('\n');
    } else if (msg.method === 'turn/completed') {
      this.active = null;
      const status = msg.params.turn?.status;
      status === 'completed' || status === 'interrupted' ? a.resolve({ text: a.text, status, model: a.model, firstDeltaMs: a.firstDeltaAt ? a.firstDeltaAt - a.startedAt : null, totalMs: Date.now() - a.startedAt })
        : a.reject(Object.assign(new Error(msg.params.turn?.error?.message || `Turn ${status}`), { info: msg.params.turn?.error?.codexErrorInfo }));
      this._release(a.threadId);
    }
  }

  // Vault memory goes into developerInstructions; if the server ever rejects that, into baseInstructions.
  _prepareStandby() {
    if (this.standby || !this.child) return;
    const memory = this.memory || '';
    const params = via => ({
      cwd: this.workDir, model: this.model, modelProvider: 'openai', ephemeral: true,
      approvalPolicy: 'never', sandbox: 'read-only',
      baseInstructions: memory && via === 'base' ? `${this.systemPrompt}

${memory}` : this.systemPrompt,
      ...(memory && via === 'developer' ? { developerInstructions: memory } : {}),
      config: this.threadConfig, selectedCapabilityRoots: [], environments: [],
    });
    const accepted = via => r => {
      if (memory && this.memoryLogged !== memory) { this.memoryLogged = memory; this.log(`memory: ${via}Instructions accepted (${memory.length} chars)`); }
      return r.thread.id;
    };
    const via = this.memoryVia || 'developer';
    const p = this.request('thread/start', params(via)).then(accepted(via), err => {
      if (!memory || via !== 'developer') throw err;
      this.log(`memory: developerInstructions rejected (${err.message}), using baseInstructions`);
      this.memoryVia = 'base';
      return this.request('thread/start', params('base')).then(accepted('base'));
    });
    p.catch(err => { if (this.standby === p) this.standby = null; this.log(`standby failed: ${err.message}`); });
    this.standby = p;
  }

  async _takeThread() {
    await this.start();
    if (!this.standby) this._prepareStandby();
    const p = this.standby; this.standby = null;
    const id = await p;
    this._prepareStandby(); // next question's thread warms up in the background
    return id;
  }

  _release(threadId) { this.request('thread/unsubscribe', { threadId }).catch(() => {}); }

  // Streams a reply. onDelta(text) is called for each chunk. model/effort/serviceTier/timeoutMs override the talk
  // brain for this turn only (measured: turn/start with another model on the warm standby thread works, §9.2).
  async ask({ text, images, onDelta, model = this.model, effort = this.effort, serviceTier = this.serviceTier, timeoutMs = this.turnTimeoutMs }) {
    if (this.active) await this.interrupt();
    const threadId = await this._takeThread();
    const startedAt = Date.now();
    const done = new Promise((resolve, reject) => {
      this.active = { threadId, onDelta, resolve, reject, startedAt, text: '', firstDeltaAt: 0, turnId: null, model };
    });
    const active = this.active;
    // No delta for turnTimeoutMs: give up on the turn instead of thinking forever.
    let timer;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { if (this.active !== active) return; active.reject(codexError('TIMEOUT', 'Codex turn timed out')); this.interrupt(); }, timeoutMs); };
    const onDeltaArmed = active.onDelta;
    active.onDelta = d => { arm(); onDeltaArmed(d); };
    arm();
    done.then(() => clearTimeout(timer), () => clearTimeout(timer));
    const input = [{ type: 'text', text }, ...images.map(url => ({ type: 'image', url }))];
    const res = await this.request('turn/start', {
      threadId, input, model, effort,
      ...(serviceTier ? { serviceTier } : {}),
    });
    active.turnId = res?.turn?.id;
    return done;
  }

  async interrupt() {
    const a = this.active;
    if (!a) return;
    this.active = null;
    a.resolve({ text: a.text, status: 'interrupted', model: a.model, firstDeltaMs: a.firstDeltaAt ? a.firstDeltaAt - a.startedAt : null, totalMs: Date.now() - a.startedAt });
    if (a.turnId) await this.request('turn/interrupt', { threadId: a.threadId, turnId: a.turnId }, 5000).catch(() => {});
    this._release(a.threadId);
  }

  // Plan usage snapshot (account/rateLimits/read), or null if unavailable.
  rateLimits() { return this.request('account/rateLimits/read', { excludeResetCreditDetails: true }).catch(() => null); }

  // The talk brain: the user's model (setModel) and Fast setting (setFast), checked against the catalog.
  _resolveTalk() {
    const t = pick('talk', this.catalog, { chosen: this.wantModel, fast: this.fast });
    if (t) Object.assign(this, { model: t.model, effort: t.effort, serviceTier: t.serviceTier });
    else Object.assign(this, { model: this.wantModel, serviceTier: this.fast ? 'priority' : null });
  }

  setModel(model) {
    this.wantModel = model;
    this._resolveTalk();
    this._replaceStandby();
  }

  setFast(on) { this.fast = !!on; this._resolveTalk(); }

  // text: the vault memory block ('' for none). The next question gets a thread that has it.
  setMemory(text) {
    if ((text || '') === (this.memory || '')) return;
    this.memory = text || '';
    this._replaceStandby();
  }

  _replaceStandby() {
    const old = this.standby;
    this.standby = null;
    old?.then(id => this._release(id), () => {});
    if (this.child) this._prepareStandby();
  }

  stop() {
    const child = this.child; this._dead(new Error('stopped'));
    child?.kill();
  }
}

// Older versions made a %TEMP%\cursor-buddy-XXXX folder per launch and often leaked it.
function sweepOldTempDirs() {
  try {
    for (const name of readdirSync(tmpdir())) {
      if (/^cursor-buddy-(?!codex$)[A-Za-z0-9]{6}$/.test(name)) try { rmSync(join(tmpdir(), name), { recursive: true, force: true }); } catch {}
    }
  } catch {}
}

module.exports = { CodexBrain, findCodex, backoffMs, CODEX_CONFIG, userMcpOff, readUserConfig };
