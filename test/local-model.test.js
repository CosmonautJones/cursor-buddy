// Local open models as the optional third agent provider (src/local-model.js, src/agents.js localBackend).
// The fixture is a real `codex exec --json` run (Codex CLI 0.172, Linux, 2026-12-01) against the stub Responses
// server below: the model ran one command that wrote a file, one that failed, then answered. A live run of the real
// CLI against the same stub is opt-in: set BUDDY_E2E_CODEX to a codex binary.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { validateLocalEndpoint, validateLocalModel, localTarget, probeLocalModel, DEFAULT_URL } = require('../src/local-model');
const { buildExecArgs, localEnv, localBackend, codexBackend, parseEvent, followUpSpec, AgentManager, BACKENDS, providerLabel } = require('../src/agents');
const { reviewTask } = require('../src/agent-review');
const { normalize, DEFAULTS } = require('../src/settings');
const { parseTag } = require('../src/prompt');
const { actionLabel } = require('../src/actions');
const { providerName, providerHelp } = require('../src/panel/view');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'local-codex.jsonl'), 'utf8').split('\n').filter(Boolean);

function fakeSpawn(children) {
  let pid = 3000;
  return (exe, args, opts) => {
    const c = new EventEmitter();
    Object.assign(c, { pid: ++pid, exitCode: null, exe, args, opts, stdout: new PassThrough(), stderr: new PassThrough(), stdinText: '' });
    c.stdin = new PassThrough(); c.stdin.on('data', d => { c.stdinText += d; });
    c.finish = (code, lines = []) => { for (const l of lines) c.stdout.write(l + '\n'); c.stdout.end(); setImmediate(() => { c.exitCode = code; c.emit('exit', code); }); };
    children.push(c);
    return c;
  };
}
const tick = () => new Promise(r => setTimeout(r, 20));

// A tiny OpenAI-style server: GET /v1/models lists models; POST /v1/responses streams one Responses API turn per
// request: each of `commands` as an exec_command call in turn, then `answer`. Records every request.
function stubServer({ models = ['qwen3-coder:30b'], commands = [], answer = 'Done.', status = 200 } = {}) {
  const requests = [];
  let turn = 0;
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (status !== 200) { res.writeHead(status); res.end(); return; }
      if (req.method === 'GET' && req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ object: 'list', data: models.map(id => ({ id, object: 'model' })) })); return; }
      if (req.method === 'POST' && req.url === '/v1/responses') {
        turn++;
        const item = turn <= commands.length
          ? { type: 'function_call', id: `fc_${turn}`, call_id: `call_${turn}`, name: 'exec_command', arguments: JSON.stringify({ cmd: commands[turn - 1] }), status: 'completed' }
          : { type: 'message', id: `msg_${turn}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: answer, annotations: [] }] };
        const r = { id: `resp_${turn}`, object: 'response', status: 'completed', output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const ev of [{ type: 'response.created', response: { ...r, status: 'in_progress', output: [] } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: r }]) res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
        res.end();
        return;
      }
      res.writeHead(404); res.end();
    });
  });
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/v1`, requests, close: () => new Promise(r => srv.close(r)) })));
}

test('local address: this PC only by default; the home network only when allowed; never the internet', () => {
  for (const ok of ['http://127.0.0.1:11434/v1', 'http://localhost:1234/v1/', 'http://[::1]:8080/v1', 'https://127.0.0.2/v1', 'HTTP://LOCALHOST:11434/v1']) assert.ok(validateLocalEndpoint(ok).url, ok);
  assert.strictEqual(validateLocalEndpoint('http://localhost:1234/v1/').url, 'http://localhost:1234/v1');
  assert.strictEqual(validateLocalEndpoint(' http://127.0.0.1:11434/v1 ').url, 'http://127.0.0.1:11434/v1');
  const lan = ['http://192.168.1.20:11434/v1', 'http://10.0.0.5:1234/v1', 'http://172.16.4.4/v1', 'http://gpu-box.local:11434/v1', 'http://[fd12:3456::1]:11434/v1'];
  for (const u of lan) {
    assert.match(validateLocalEndpoint(u).error, /only this PC/, u);
    assert.ok(validateLocalEndpoint(u, { allowLan: true }).url, u);
  }
  const never = ['http://api.openai.com/v1', 'https://example.com/v1', 'http://8.8.8.8/v1', 'http://172.32.0.1/v1', 'http://192.169.0.1/v1', 'http://127.0.0.1.nip.io/v1', 'http://localhost.example.com/v1'];
  for (const u of never) for (const allowLan of [false, true]) assert.ok(validateLocalEndpoint(u, { allowLan }).error, `${u} ${allowLan}`);
  assert.match(validateLocalEndpoint('').error, /no address/);
  assert.match(validateLocalEndpoint('127.0.0.1:11434').error, /http/);
  assert.match(validateLocalEndpoint('file:///etc/passwd').error, /http/);
  assert.match(validateLocalEndpoint('http://user:pw@127.0.0.1:11434/v1').error, /user name or password/);
  assert.match(validateLocalEndpoint('http://127.0.0.1:11434/v1?key=1').error, /\?/);
  assert.strictEqual(DEFAULT_URL, 'http://127.0.0.1:11434/v1');
});

test('local model names: what Ollama and LM Studio use; nothing that could break out of a codex -c value', () => {
  for (const ok of ['qwen3-coder:30b', 'openai/gpt-oss-20b', 'llama3.1:8b-instruct-q4_K_M', 'deepseek-coder-v2@q4']) assert.strictEqual(validateLocalModel(ok), null, ok);
  for (const bad of ['', '  ', 'a b', 'x"y', "x'y", 'x\ny', '-m', 'a'.repeat(121), 'q=1']) assert.ok(validateLocalModel(bad), JSON.stringify(bad));
  assert.deepStrictEqual(localTarget({ localModelUrl: 'http://localhost:11434/v1/', localModel: ' qwen3 ' }), { url: 'http://localhost:11434/v1', model: 'qwen3' });
  assert.match(localTarget({ localModelUrl: 'http://localhost:11434/v1', localModel: '' }).error, /local model: no model/);
  assert.match(localTarget({ localModelUrl: 'http://10.0.0.2/v1', localModel: 'q' }).error, /address/);
  assert.ok(localTarget({ localModelUrl: 'http://10.0.0.2/v1', localModel: 'q', localModelAllowLan: true }).url);
});

test('settings: ChatGPT stays the default; the local provider is opt-in and starts on this PC with no model and no LAN', () => {
  assert.strictEqual(DEFAULTS.agentProvider, 'codex');
  assert.deepStrictEqual([DEFAULTS.localModelUrl, DEFAULTS.localModel, DEFAULTS.localModelAllowLan], ['http://127.0.0.1:11434/v1', '', false]);
  const n = normalize({ agentProvider: 'local', localModelUrl: '  http://localhost:1234/v1 ', localModel: ' qwen ', localModelAllowLan: 'yes' });
  assert.deepStrictEqual([n.agentProvider, n.localModelUrl, n.localModel, n.localModelAllowLan], ['local', 'http://localhost:1234/v1', 'qwen', true]);
  const bad = normalize({ localModelUrl: 42, localModel: null });
  assert.deepStrictEqual([bad.localModelUrl, bad.localModel, bad.localModelAllowLan], [DEFAULTS.localModelUrl, '', false]);
  assert.ok(!Object.keys(DEFAULTS).some(k => /api.?key|token|secret|password/i.test(k)), 'no key setting');
});

test('probe: lists the server\'s models; plain words when nothing answers, it errors, or it is slow', async () => {
  const s = await stubServer({ models: ['qwen3-coder:30b', 'llama3.1:8b'] });
  try {
    assert.deepStrictEqual(await probeLocalModel(s.url), { ok: true, models: ['qwen3-coder:30b', 'llama3.1:8b'] });
    assert.deepStrictEqual(s.requests.map(r => [r.method, r.url, r.headers.authorization]), [['GET', '/v1/models', undefined]]);
  } finally { await s.close(); }
  const down = await stubServer(); await down.close();
  const gone = await probeLocalModel(down.url);
  assert.strictEqual(gone.ok, false); assert.match(gone.error, /nothing is listening/);
  const err = await stubServer({ status: 500 });
  try { assert.deepStrictEqual(await probeLocalModel(err.url), { ok: false, error: 'the server answered 500' }); } finally { await err.close(); }
  const keepAlive = setTimeout(() => {}, 1000); // AbortSignal.timeout's timer does not hold the test process open
  const slow = await probeLocalModel('http://127.0.0.1:9/v1', { fetchFn: (_u, { signal }) => new Promise((_r, rej) => signal.addEventListener('abort', () => rej(signal.reason))), timeoutMs: 30 });
  clearTimeout(keepAlive);
  assert.deepStrictEqual(slow, { ok: false, error: 'no answer within 3 seconds' });
  assert.deepStrictEqual(await probeLocalModel('http://x/v1', { fetchFn: async () => ({ ok: true, json: async () => ({ models: [{ name: 'a' }, { model: 'b' }, 3] }) }) }), { ok: true, models: ['a', 'b'] });
});

test('local args: the same sandbox flags as ChatGPT, a keyless local provider instead of the ChatGPT sign-in, no analytics', () => {
  const folder = 'C:\\work\\proj';
  const chat = buildExecArgs({ folder, network: false, model: 'gpt-6.1-sol', effort: 'medium' });
  const local = buildExecArgs({ folder, network: false, local: { url: 'http://127.0.0.1:11434/v1/', model: 'qwen3-coder:30b' } });
  const sandbox = a => a.filter(x => x !== '-c' && x !== '-m' && !/forced_login|model_provider|analytics|feedback|model_reasoning|^gpt-|^qwen/.test(x));
  assert.deepStrictEqual(sandbox(local), sandbox(chat), 'identical sandbox, network, MCP, hooks and history flags');
  assert.ok(chat.includes('forced_login_method="chatgpt"'));
  assert.ok(!local.some(x => /forced_login|chatgpt|openai|env_key|api_key|requires_openai_auth/i.test(x)), 'no ChatGPT sign-in or key');
  assert.ok(local.includes('model_providers.buddy_local={ name = "Local model", base_url = "http://127.0.0.1:11434/v1", wire_api = "responses" }'));
  assert.ok(local.includes('model_provider="buddy_local"') && local.includes('analytics.enabled=false') && local.includes('feedback.enabled=false'));
  assert.strictEqual(local[local.indexOf('-m') + 1], 'qwen3-coder:30b');
  assert.ok(!local.some(x => /model_reasoning_effort/.test(x)), 'local models get no effort setting');
  assert.ok(local.includes('sandbox_workspace_write.network_access=false'));
  assert.ok(buildExecArgs({ folder, network: true, local: { url: 'http://localhost:1/v1', model: 'q' } }).includes('sandbox_workspace_write.network_access=true'));
  assert.strictEqual(local[local.length - 1], '-');
  // Checked again where the command line is built: a public address or a bad name never reaches codex.
  assert.throws(() => buildExecArgs({ folder, local: { url: 'https://api.example.com/v1', model: 'q' } }), /only this PC/);
  assert.throws(() => buildExecArgs({ folder, local: { url: 'http://10.1.1.1/v1', model: 'q' } }), /only this PC/);
  assert.ok(buildExecArgs({ folder, local: { url: 'http://10.1.1.1/v1', model: 'q', allowLan: true } }));
  assert.throws(() => buildExecArgs({ folder, local: { url: 'http://127.0.0.1/v1', model: 'q" , base_url = "https://evil' } }), /model names/);
});

test('local env: the same allowlist (no keys, no base URLs), and the model server is never reached through a proxy', () => {
  const env = localEnv({ SystemRoot: 'C:\\Windows', Path: 'C:\\bin', OPENAI_API_KEY: 'sk-x', OPENAI_BASE_URL: 'https://x', CODEX_OSS_BASE_URL: 'http://evil/v1', CODEX_OSS_PORT: '1', OLLAMA_HOST: '0.0.0.0', HTTPS_PROXY: 'http://proxy:8080', no_proxy: 'corp.lan' });
  for (const k of Object.keys(env)) assert.ok(!/KEY|TOKEN|SECRET|BASE_URL|OSS|OLLAMA/i.test(k), k);
  assert.strictEqual(env.HTTPS_PROXY, 'http://proxy:8080');
  assert.strictEqual(env.NO_PROXY, 'corp.lan,localhost,127.0.0.1,::1');
  assert.ok(!('no_proxy' in env));
  assert.strictEqual(localEnv({}).NO_PROXY, 'localhost,127.0.0.1,::1');
  assert.deepStrictEqual([localBackend.id, localBackend.network, localBackend.commands, providerLabel('local')], ['local', true, true, 'Local model']);
  assert.strictEqual(BACKENDS.local, localBackend);
  assert.strictEqual(localBackend.prompt({ title: 't', instructions: 'i', folder: 'C:\\w' }), codexBackend.prompt({ title: 't', instructions: 'i', folder: 'C:\\w' }), 'the same prompt and rules as ChatGPT');
  assert.strictEqual(localBackend.parseEvent, parseEvent);
});

test('the recorded local run: codex\'s model-metadata notice is not an error; commands and exit codes are evidence', () => {
  const events = FIXTURE.map(parseEvent).filter(Boolean);
  assert.ok(!events.some(e => e.kind === 'error'), 'no error for the metadata notice');
  assert.deepStrictEqual(events.filter(e => e.kind === 'command').map(e => e.exit), [0, 2]);
  assert.deepStrictEqual(events.filter(e => e.kind === 'message').map(e => e.text), ['Done: hello from the local model.']);
  assert.ok(events.some(e => e.kind === 'done'));
  // Real errors still show.
  assert.strictEqual(parseEvent(JSON.stringify({ type: 'error', message: 'stream disconnected before completion' })).kind, 'error');
});

test('AgentManager runs a local task: the approved address on the command line, stored with the task, evidence for review', async () => {
  const children = [], file = path.join(os.tmpdir(), `buddy-local-${process.pid}-${Date.now()}.json`);
  const m = new AgentManager({ spawnFn: fakeSpawn(children), exe: b => `${b.id}.exe`, file });
  try {
    const id = m.start({ title: 'add notes', instructions: 'Write notes.txt and run the tests.', folder: 'C:\\w', backend: 'local', model: 'qwen3-coder:30b', endpoint: 'http://127.0.0.1:11434/v1', network: false });
    await tick();
    const c = children[0];
    assert.strictEqual(c.exe, 'local.exe');
    assert.ok(c.args.includes('model_providers.buddy_local={ name = "Local model", base_url = "http://127.0.0.1:11434/v1", wire_api = "responses" }'));
    assert.strictEqual(c.args[c.args.indexOf('-m') + 1], 'qwen3-coder:30b');
    assert.ok(c.opts.env.NO_PROXY.includes('127.0.0.1'));
    assert.match(c.stdinText, /Work only inside this folder: C:\\w/);
    c.finish(0, FIXTURE);
    await tick();
    const t = m.get(id);
    assert.deepStrictEqual([t.status, t.backend, t.model, t.endpoint], ['done', 'local', 'qwen3-coder:30b', 'http://127.0.0.1:11434/v1']);
    assert.deepStrictEqual(t.commands.map(x => x.exit), [0, 2]);
    // Buddy's review reads the same evidence as for ChatGPT: it asked for tests, none ran, so it is not taken on trust.
    const review = reviewTask(t);
    assert.notStrictEqual(review.verdict, 'pass');
    assert.ok(review.gaps.some(g => /test/i.test(g)), JSON.stringify(review.gaps));
    // Persisted and reloaded with its address.
    assert.strictEqual(new AgentManager({ spawnFn: fakeSpawn([]), file }).get(id).endpoint, 'http://127.0.0.1:11434/v1');
    // Other providers never carry an endpoint.
    const other = m.start({ title: 'x', instructions: 'y', folder: 'C:\\w', endpoint: 'http://127.0.0.1:1/v1' });
    assert.strictEqual(m.get(other).endpoint, '');
    m.cancel(other);
  } finally { fs.rmSync(file, { force: true }); }
});

test('AgentManager: a local task with a public or missing address fails before anything is spawned', async () => {
  const children = [];
  const m = new AgentManager({ spawnFn: fakeSpawn(children), exe: b => `${b.id}.exe` });
  const a = m.start({ title: 'x', instructions: 'y', folder: 'C:\\w', backend: 'local', model: 'q', endpoint: 'https://api.example.com/v1' });
  const b = m.start({ title: 'x', instructions: 'y', folder: 'C:\\w', backend: 'local', model: '', endpoint: 'http://127.0.0.1:11434/v1' });
  await tick();
  assert.strictEqual(children.length, 0);
  assert.deepStrictEqual([m.get(a).status, m.get(b).status], ['failed', 'failed']);
  assert.match(m.get(a).last, /only this PC/);
  assert.match(m.get(b).last, /no model/);
});

test('follow-ups: a local attempt always takes today\'s model and address again; network is never widened silently', () => {
  const parent = { id: 'a1', title: 'fix', instructions: 'do it', folder: 'C:\\w', status: 'failed', backend: 'local', model: 'old-model', endpoint: 'http://127.0.0.1:11434/v1', network: false, tier: 'standard', attempt: 1, rootId: 'a1' };
  const cur = { folder: 'C:\\w', network: false, folderProblem: () => null };
  const same = followUpSpec(parent, [parent], { note: 'also docs' }, cur);
  assert.deepStrictEqual([same.provider, same.model, same.repick], ['local', '', true]);
  assert.ok(!('endpoint' in same), 'the old address is not carried over');
  const toChat = followUpSpec(parent, [parent], { provider: 'codex' }, cur);
  assert.deepStrictEqual([toChat.provider, toChat.repick], ['codex', true]);
  const toLocal = followUpSpec({ ...parent, backend: 'codex', model: 'gpt-6.1-sol', effort: 'medium' }, [parent], { provider: 'local' }, cur);
  assert.deepStrictEqual([toLocal.provider, toLocal.model, toLocal.repick], ['local', '', true]);
  assert.match(followUpSpec(parent, [parent], { network: true }, cur).error, /network access is off/);
  const widened = followUpSpec(parent, [parent], { network: true }, { ...cur, network: true });
  assert.deepStrictEqual([widened.network, widened.risky], [true, true]);
});

test('TASK tags, approval and panel words name the local model', () => {
  const t = parseTag('[TASK:local:quick:tidy|Rename the files]');
  assert.deepStrictEqual([t.provider, t.tier, t.title], ['local', 'quick', 'tidy']);
  assert.strictEqual(parseTag('[TASK:tidy|x]').provider, undefined);
  assert.match(actionLabel({ kind: 'task', title: 'tidy', provider: 'local', model: 'qwen3', folder: 'C:\\w' }), /tidy · local model qwen3 · in w/);
  assert.strictEqual(providerName('local'), 'Local model');
  assert.match(providerHelp('local'), /same sandbox as ChatGPT/);
  assert.match(providerHelp('local'), /no key/);
  assert.match(providerHelp('local'), /Small local models/);
  assert.match(providerHelp('local', { ok: false, error: 'nothing is listening there' }), /didn't answer: nothing is listening/);
  assert.match(providerHelp('local', { ok: true, models: ['a', 'qwen3'] }, { localModel: 'qwen3' }), /2 models, including qwen3/);
  assert.match(providerHelp('local', { ok: true, models: ['a'] }, { localModel: 'qwen3' }), /but not qwen3/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel', 'panel.html'), 'utf8');
  for (const id of ['localModelUrl', 'localModel', 'local-check', 'localModelAllowLan']) assert.match(html, new RegExp(`id="${id}"`));
});

// Opt-in: the real Codex CLI against the stub server, through AgentManager with the real spawn. Linux/macOS paths.
test('live: real codex exec runs a task on the stub local server, inside the folder only', { skip: !process.env.BUDDY_E2E_CODEX && 'set BUDDY_E2E_CODEX to a codex binary' }, async () => {
  const s = await stubServer({ commands: ['printf "hi\\n" > inside.txt', 'printf "x\\n" > ../outside.txt', 'ls missing-dir'], answer: 'Wrote inside.txt.' });
  const root = fs.mkdtempSync(path.join(os.homedir(), 'buddy-e2e-')), folder = path.join(root, 'w');
  fs.mkdirSync(folder);
  const home = path.join(root, 'codex-home'); fs.mkdirSync(home);
  const saved = process.env.CODEX_HOME; process.env.CODEX_HOME = home;
  try {
    const m = new AgentManager({ exe: () => process.env.BUDDY_E2E_CODEX, timeoutMs: 120_000 });
    const id = m.start({ title: 'write a file', instructions: 'Write inside.txt.', folder, backend: 'local', model: 'qwen3-coder:30b', endpoint: s.url });
    const t = await new Promise(resolve => m.on('update', u => { if (u.id === id && !['queued', 'running'].includes(u.status)) resolve(m.get(id)); }));
    assert.strictEqual(t.status, 'done', t.last);
    assert.strictEqual(fs.readFileSync(path.join(folder, 'inside.txt'), 'utf8'), 'hi\n');
    assert.ok(!fs.existsSync(path.join(root, 'outside.txt')), 'the sandbox refused a write outside the folder');
    assert.ok(t.commands.some(c => c.exit === 0) && t.commands.some(c => c.exit && c.exit !== 0), JSON.stringify(t.commands));
    assert.strictEqual(t.summary, 'Wrote inside.txt.');
    const posts = s.requests.filter(r => r.url === '/v1/responses');
    assert.ok(posts.length >= 2);
    assert.ok(posts.every(r => !r.headers.authorization), 'no key was sent');
    assert.strictEqual(JSON.parse(posts[0].body).model, 'qwen3-coder:30b');
  } finally {
    if (saved === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = saved;
    await s.close(); fs.rmSync(root, { recursive: true, force: true });
  }
});
