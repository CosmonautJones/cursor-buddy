// Claude Code as the optional second agent provider (src/agents.js claudeBackend, src/claude.js), run against a
// stubbed CLI: the fixture is a real `claude -p --output-format stream-json` run (Claude Code 2.1.333, 2026-12-01)
// with its paths rewritten to Windows ones. It tried a write outside the folder (refused), a shell command (no such
// tool) and a write inside the folder (allowed).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { buildClaudeArgs, claudeEnv, parseClaudeEvent, claudeModel, claudeBackend, codexBackend, BACKENDS, PROVIDERS, providerLabel, agentPrompt, followUpSpec, AgentManager } = require('../src/agents');
const { reviewTask } = require('../src/agent-review');
const { findClaude } = require('../src/claude');
const { normalize, DEFAULTS } = require('../src/settings');
const { parseTag } = require('../src/prompt');
const { actionLabel } = require('../src/actions');
const { providerName, providerHelp } = require('../src/panel/view');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'claude-stream.jsonl'), 'utf8').split('\n').filter(Boolean);

function fakeSpawn(children) {
  let pid = 2000;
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
const exe = b => `${b.id}.exe`;

test('ChatGPT stays the default provider; Claude Code is one opt-in choice', () => {
  assert.strictEqual(DEFAULTS.agentProvider, 'codex');
  assert.strictEqual(normalize({}).agentProvider, 'codex');
  assert.strictEqual(normalize({ agentProvider: 'claude' }).agentProvider, 'claude');
  for (const bad of ['openai', 'CLAUDE', '', null, 3]) assert.strictEqual(normalize({ agentProvider: bad }).agentProvider, 'codex');
  assert.deepStrictEqual(PROVIDERS, ['codex', 'claude', 'local']);
  assert.strictEqual(new AgentManager({ spawnFn: fakeSpawn([]), exe }).backend.id, 'codex');
  assert.deepStrictEqual([providerLabel('codex'), providerLabel('claude')], ['ChatGPT', 'Claude Code']);
  assert.deepStrictEqual([codexBackend.network, codexBackend.commands, claudeBackend.network, claudeBackend.commands], [true, true, false, false]);
});

test('Claude args: print mode, restricted, file tools only, no MCP, nothing kept; the model only when a tier picks one', () => {
  const a = buildClaudeArgs();
  for (const f of ['-p', '--restricted', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands']) assert.ok(a.includes(f), f);
  const val = f => a[a.indexOf(f) + 1];
  assert.strictEqual(val('--output-format'), 'stream-json');
  assert.strictEqual(val('--permission-mode'), 'dontAsk');
  assert.strictEqual(val('--tools'), 'Read,Edit,Write,Glob,Grep');
  assert.strictEqual(val('--allowedTools'), 'Read,Edit,Write,Glob,Grep');
  for (const t of ['Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Task']) assert.ok(val('--disallowedTools').split(',').includes(t), t);
  // Never anything that widens it: no bypass, no extra folders, no MCP config, no user settings, no prompt argument.
  for (const bad of ['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--add-dir', '--mcp-config', '--settings', '--setting-sources', 'bypassPermissions', 'acceptEdits'])
    assert.ok(!a.includes(bad), bad);
  assert.ok(!a.includes('--model'));
  assert.deepStrictEqual(buildClaudeArgs({ model: 'opus' }).slice(-2), ['--model', 'opus']);
  assert.deepStrictEqual([claudeModel('quick'), claudeModel('standard'), claudeModel('deep'), claudeModel('nope')], ['haiku', '', 'opus', '']);
});

test('Claude env: the allowlist only, never an Anthropic key or token; its own config folder kept, telemetry off', () => {
  const env = claudeEnv({
    PATH: 'C:\\bin', USERPROFILE: 'C:\\Users\\t', APPDATA: 'C:\\Users\\t\\AppData\\Roaming', CLAUDE_CONFIG_DIR: 'C:\\cc', CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Git\\bin\\bash.exe',
    ANTHROPIC_API_KEY: 'sk-ant-x', ANTHROPIC_AUTH_TOKEN: 't', ANTHROPIC_BASE_URL: 'http://evil', CLAUDE_CODE_OAUTH_TOKEN: 'o', OPENAI_API_KEY: 'sk', CODEX_HOME: 'C:\\codex', GITHUB_TOKEN: 'g', NODE_OPTIONS: '--require x',
  });
  assert.deepStrictEqual(Object.keys(env).sort(), ['APPDATA', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'CLAUDE_CODE_GIT_BASH_PATH', 'CLAUDE_CONFIG_DIR', 'PATH', 'USERPROFILE']);
  assert.strictEqual(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, '1');
});

test('Claude prompt: same rules and markers, but it is told it cannot run commands and must not claim tests pass', () => {
  const p = claudeBackend.prompt({ title: 't', instructions: 'fix it', folder: 'D:\\proj', workdir: 'C:\\wt\\a1', context: '' });
  assert.match(p, /Work only inside this folder: C:\\wt\\a1/);
  assert.match(p, /cannot run commands, scripts or tests/);
  assert.match(p, /Never claim tests pass/);
  assert.match(p, /"BLOCKED:"/); assert.match(p, /"NEEDS YOU:"/);
  assert.doesNotMatch(p, /run it, and keep it/);
  assert.match(agentPrompt('t', 'i', 'D:\\p'), /run it, and keep it/); // ChatGPT's prompt is unchanged
});

test('parseClaudeEvent: the real run maps to started, edits, refused tools, the summary and done', () => {
  const events = FIXTURE.flatMap(l => [].concat(parseClaudeEvent(l) || []));
  assert.deepStrictEqual(events[0], { kind: 'progress', text: 'started' });
  const errors = events.filter(e => e.kind === 'error').map(e => e.text);
  assert.ok(errors.some(e => /outside D:\\proj/.test(e)), errors.join(' | '));
  assert.ok(errors.some(e => /No such tool available: Bash/.test(e)), errors.join(' | '));
  assert.ok(errors.some(e => /^not allowed: Write D:\\other\\outside\.txt/.test(e)), errors.join(' | '));
  assert.ok(errors.every(e => !/<\/?tool_use_error>/.test(e)));
  const last = events[events.length - 1], summary = events.filter(e => e.kind === 'message').pop();
  assert.strictEqual(last.kind, 'done');
  assert.match(summary.text, /^1\) Failed: writing/);
  for (const bad of ['', 'not json', '[]', 'null', '{"type":"rate_limit_event"}', '{"type":"assistant","message":{"content":[]}}']) assert.strictEqual(parseClaudeEvent(bad), null, bad);
  assert.deepStrictEqual(parseClaudeEvent('{"type":"result","subtype":"error_max_turns","is_error":true}'), [{ kind: 'failed', text: 'error_max_turns' }]);
  assert.deepStrictEqual(parseClaudeEvent('{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}'), [{ kind: 'failed', text: 'Not logged in · Please run /login' }]);
});

test('AgentManager runs a Claude task on its CLI with its args, env and prompt, and records the same evidence', async () => {
  const children = [];
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
  try {
    const m = new AgentManager({ spawnFn: fakeSpawn(children), exe, kill: () => {}, timeoutMs: 3000 });
    const id = m.start({ title: 'make inside.txt', instructions: 'Create inside.txt containing ok.', folder: 'D:\\proj', backend: 'claude', tier: 'deep', model: 'opus', network: true });
    const c = children[0];
    assert.strictEqual(c.exe, 'claude.exe');
    assert.deepStrictEqual(c.args, buildClaudeArgs({ model: 'opus' }));
    assert.strictEqual(c.opts.cwd, 'D:\\proj');
    assert.ok(!('ANTHROPIC_API_KEY' in c.opts.env));
    await tick();
    assert.match(c.stdinText, /^Task: make inside\.txt/);
    assert.match(c.stdinText, /cannot run commands/);
    c.finish(0, FIXTURE);
    await tick();
    const t = m.get(id);
    // network was asked for, but Claude Code has no network tools: the task records it off.
    assert.deepStrictEqual([t.status, t.backend, t.network, t.files, t.filesChanged, t.commands], ['done', 'claude', false, ['inside.txt'], 1, []]);
    assert.match(t.summary, /^1\) Failed: writing/);
    // The same review runs on it: no commands ran, so a request for tests is never taken on its word.
    const r = reviewTask({ ...t, instructions: 'Create inside.txt and run the tests.' });
    assert.ok(r.gaps.some(g => /never ran any/.test(g)), r.gaps.join(' | '));
  } finally { delete process.env.ANTHROPIC_API_KEY; }
});

test('AgentManager: a refused Claude run (not signed in, a crash) fails, BLOCKED still wins, and an unknown provider never starts', async () => {
  const children = [];
  const m = new AgentManager({ spawnFn: fakeSpawn(children), exe, kill: () => {}, maxRunning: 3, timeoutMs: 3000 });
  const a = m.start({ title: 'a', instructions: 'x', folder: 'D:\\pa', backend: 'claude' });
  const b = m.start({ title: 'b', instructions: 'x', folder: 'D:\\pb', backend: 'claude' });
  const c = m.start({ title: 'c', instructions: 'x', folder: 'D:\\pc', backend: 'claude' });
  children[0].finish(1, ['{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}']);
  children[1].finish(0, ['{"type":"assistant","message":{"content":[{"type":"text","text":"partial"}]}}']); // ended without a result
  children[2].finish(0, ['{"type":"result","subtype":"success","is_error":false,"result":"BLOCKED: the file is outside the folder."}']);
  await tick();
  assert.deepStrictEqual([m.get(a).status, m.get(a).last], ['failed', 'Not logged in · Please run /login']);
  assert.deepStrictEqual([m.get(b).status, m.get(b).last], ['failed', 'stopped before finishing']);
  assert.deepStrictEqual([m.get(c).status, m.get(c).blocker], ['blocked', 'the file is outside the folder.']);
  assert.throws(() => m.start({ title: 'd', instructions: 'x', folder: 'D:\\p', backend: 'gemini' }), /unknown agent provider/);
  // The CLI missing: the task fails with the reason, nothing spawns.
  const m2 = new AgentManager({ spawnFn: fakeSpawn([]), exe: bk => { if (bk.id === 'claude') throw new Error('Claude Code CLI not found.'); return 'codex.exe'; }, kill: () => {} });
  const d = m2.start({ title: 'd', instructions: 'x', folder: 'D:\\p', backend: 'claude' });
  assert.deepStrictEqual([m2.get(d).status, m2.get(d).last], ['failed', 'Claude Code CLI not found.']);
});

test('ChatGPT and Claude tasks run side by side under the same cap, each on its own CLI', async () => {
  const children = [];
  const m = new AgentManager({ spawnFn: fakeSpawn(children), exe, kill: () => {}, maxRunning: 2 });
  // Separate folders: tasks without a worktree in one folder take turns (src/agents.js), which isn't what this tests.
  m.start({ title: 'a', instructions: 'x', folder: 'D:\\p1' });
  m.start({ title: 'b', instructions: 'x', folder: 'D:\\p2', backend: 'claude' });
  const q = m.start({ title: 'c', instructions: 'x', folder: 'D:\\p3', backend: 'claude' });
  assert.deepStrictEqual(children.map(c => c.exe), ['codex.exe', 'claude.exe']);
  assert.strictEqual(m.get(q).status, 'queued');
  assert.strictEqual(children[0].args[0], 'exec');
  children[0].finish(0, ['{"type":"turn.completed"}']);
  await tick();
  assert.deepStrictEqual(children.map(c => c.exe), ['codex.exe', 'claude.exe', 'claude.exe']);
  m.cancelAll(); // no 15-minute timers left behind
});

test('followUpSpec keeps the provider, can switch it, and never gives Claude Code network', () => {
  const folder = 'D:\\p', current = { folder, network: true, folderProblem: () => null };
  const claudeTask = { id: 'a1', title: 't', instructions: 'do', folder, status: 'failed', backend: 'claude', tier: 'deep', model: 'opus', effort: '', network: false, attempt: 1 };
  const same = followUpSpec(claudeTask, [claudeTask], { note: 'again' }, current);
  assert.deepStrictEqual([same.provider, same.model, same.network, same.repick], ['claude', 'opus', false, undefined]);
  const asked = followUpSpec(claudeTask, [claudeTask], { note: 'with web', network: true }, current);
  assert.deepStrictEqual([asked.network, asked.risky], [false, undefined]); // nothing to ask: it can't get network
  const toChatGPT = followUpSpec(claudeTask, [claudeTask], { note: 'on chatgpt', provider: 'codex', network: true }, current);
  assert.deepStrictEqual([toChatGPT.provider, toChatGPT.model, toChatGPT.repick, toChatGPT.network, toChatGPT.risky], ['codex', '', true, true, true]);
  const codexTask = { ...claudeTask, backend: 'codex', model: 'gpt-6-astra', effort: 'high', network: true };
  const toClaude = followUpSpec(codexTask, [codexTask], { note: 'x', provider: 'claude' }, current);
  assert.deepStrictEqual([toClaude.provider, toClaude.network, toClaude.repick, toClaude.model], ['claude', false, true, '']);
  assert.deepStrictEqual(followUpSpec(codexTask, [codexTask], { provider: 'gemini' }, current), { error: 'unknown provider' });
  // An old task saved before providers existed (or a test backend) reruns on ChatGPT.
  assert.strictEqual(followUpSpec({ ...codexTask, backend: undefined }, [], {}, current).provider, 'codex');
  assert.strictEqual(followUpSpec({ ...codexTask, backend: 'fake' }, [], {}, current).provider, 'codex');
});

test('TASK tags may name the provider; the approval says when Claude Code runs it', () => {
  assert.deepStrictEqual(parseTag('[TASK:claude:fix it|Fix sum.js.]'), { kind: 'task', title: 'fix it', instructions: 'Fix sum.js.', tier: 'standard', provider: 'claude' });
  assert.deepStrictEqual(parseTag('[TASK:deep:claude:fix it|x]'), { kind: 'task', title: 'fix it', instructions: 'x', tier: 'deep', provider: 'claude' });
  assert.deepStrictEqual(parseTag('[TASK:claude:quick:fix it|x]'), { kind: 'task', title: 'fix it', instructions: 'x', tier: 'quick', provider: 'claude' });
  assert.strictEqual(parseTag('[TASK:chatgpt:fix it|x]').provider, 'codex');
  assert.strictEqual(parseTag('[TASK:fix it|x]').provider, undefined); // Settings decides
  assert.strictEqual(parseTag('[TASK:claude:claude:x|y]').title, 'claude:x');
  assert.strictEqual(actionLabel({ kind: 'task', title: 'fix it', provider: 'claude', folder: 'D:\\code\\app' }), 'start agent: fix it · Claude Code · in app');
  assert.strictEqual(actionLabel({ kind: 'task', title: 'fix it', provider: 'codex', folder: 'D:\\code\\app' }), 'start agent: fix it · in app');
  assert.match(actionLabel({ kind: 'task', batch: [{ title: 'a', provider: 'claude' }, { title: 'b' }], folder: 'D:\\x' }), /a · Claude Code, b · in x/);
});

test('panel words: the card names the provider, Settings says what Claude Code can and cannot do', () => {
  assert.deepStrictEqual([providerName('codex'), providerName('claude'), providerName(undefined)], ['ChatGPT', 'Claude Code', 'ChatGPT']);
  assert.match(providerHelp('codex'), /ChatGPT/);
  assert.match(providerHelp('claude'), /no commands, tests or internet/);
  assert.match(providerHelp('claude'), /never sees a key/);
  assert.match(providerHelp('claude', { found: false }), /isn't installed/);
  assert.doesNotMatch(providerHelp('claude', { found: true }), /isn't installed/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel', 'panel.html'), 'utf8');
  assert.match(html, /<select class="popup" id="agentProvider"><option value="codex">ChatGPT \(Codex\)<\/option><option value="claude">Claude Code<\/option><option value="local">Local model<\/option><\/select>/);
});

test('findClaude: BUDDY_CLAUDE_EXE, then claude.exe on PATH, then the native installer folder; never a .cmd shim', () => {
  const has = set => f => set.has(f);
  assert.strictEqual(findClaude({ BUDDY_CLAUDE_EXE: 'C:\\x\\claude.exe' }, has(new Set(['C:\\x\\claude.exe']))), 'C:\\x\\claude.exe');
  assert.throws(() => findClaude({ BUDDY_CLAUDE_EXE: 'C:\\nope.exe' }, () => false), e => e.code === 'NOT_INSTALLED' && /BUDDY_CLAUDE_EXE/.test(e.message));
  const onPath = path.join('C:\\b', 'claude.exe');
  assert.strictEqual(findClaude({ PATH: 'C:\\a;C:\\b' }, has(new Set([onPath]))), onPath);
  const native = path.join('C:\\Users\\t', '.local', 'bin', 'claude.exe');
  assert.strictEqual(findClaude({ PATH: 'C:\\a', USERPROFILE: 'C:\\Users\\t' }, has(new Set([native]))), native);
  assert.throws(() => findClaude({ PATH: 'C:\\npm' }, has(new Set([path.join('C:\\npm', 'claude.cmd')]))), e => e.code === 'NOT_INSTALLED');
  assert.ok(BACKENDS.claude.exe);
});
