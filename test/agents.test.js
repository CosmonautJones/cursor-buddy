const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { buildExecArgs, agentPrompt, parseEvent, unwrapShell, validateAgentFolder, firstSentences, AgentManager } = require('../src/agents');

test('buildExecArgs: the measured sandbox flags, folder, prompt on stdin', () => {
  const args = buildExecArgs({ folder: 'D:\\work\\proj', network: false });
  for (const f of ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules']) assert.ok(args.includes(f), f);
  assert.strictEqual(args[args.indexOf('-s') + 1], 'workspace-write');
  assert.strictEqual(args[args.indexOf('-C') + 1], 'D:\\work\\proj');
  const c = args.filter((a, i) => args[i - 1] === '-c');
  for (const kv of ['forced_login_method="chatgpt"', 'windows.sandbox="unelevated"', 'sandbox_workspace_write.network_access=false', 'approval_policy="never"', 'mcp_servers={}', 'features.apps=false', 'features.hooks=false', 'features.multi_agent=false', 'web_search="disabled"', 'history.persistence="none"']) assert.ok(c.includes(kv), kv);
  assert.strictEqual(args.at(-1), '-');
  assert.ok(buildExecArgs({ folder: 'D:\\x', network: true }).includes('sandbox_workspace_write.network_access=true'));
  assert.ok(buildExecArgs({ folder: 'D:\\x' }).includes('sandbox_workspace_write.network_access=false'));
  for (const net of [true, false]) for (const a of buildExecArgs({ folder: 'D:\\x', network: net })) assert.ok(!/danger|bypass/i.test(a), a);
});

test('agentPrompt confines the agent, asks for kept scripts and a spoken summary', () => {
  const p = agentPrompt('rename photos', 'Prefix every jpg with 2024_.', 'D:\\Photos');
  assert.match(p, /Task: rename photos/);
  assert.match(p, /Prefix every jpg with 2024_\./);
  assert.match(p, /Work only inside this folder: D:\\Photos/);
  assert.match(p, /scripts\/<name>\.ps1\), run it, and keep it/);
  assert.match(p, /one or two plain sentences/);
});

test('parseEvent on a recorded codex exec --json run (0.162.1, paths sanitised)', () => {
  const lines = fs.readFileSync(path.join(__dirname, 'fixtures', 'codex-exec.jsonl'), 'utf8').trim().split('\n');
  const evs = lines.map(parseEvent);
  assert.deepStrictEqual(evs[0], { kind: 'progress', text: 'started' });
  assert.strictEqual(evs[1], null); // turn.started
  assert.strictEqual(evs[2].kind, 'message');
  assert.strictEqual(evs[3].kind, 'progress');
  assert.match(evs[3].text, /^running New-Item -ItemType File -Path a\.txt,b\.txt/);
  assert.ok(evs[3].text.length <= 'running '.length + 60);
  assert.strictEqual(evs[4], null); // command finished: nothing new to show
  assert.strictEqual(evs[5].kind, 'message');
  assert.match(evs[5].text, /^Created a\.txt and b\.txt/);
  assert.strictEqual(evs[6].kind, 'done');
  assert.strictEqual(evs[6].usage.input_tokens, 45847);
});

// Shapes from the same codex version that the recorded run happened not to produce.
test('parseEvent: file changes, ignored warnings, errors, failures and junk', () => {
  const ev = o => parseEvent(JSON.stringify(o));
  assert.deepStrictEqual(ev({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'a', kind: 'add' }, { path: 'b', kind: 'update' }, { path: 'c', kind: 'delete' }] } }), { kind: 'progress', text: 'edited 3 files', files: ['a', 'b', 'c'] });
  assert.deepStrictEqual(ev({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'a', kind: 'add' }] } }), { kind: 'progress', text: 'edited 1 file', files: ['a'] });
  assert.strictEqual(ev({ type: 'item.completed', item: { type: 'error', message: 'Codex is ignoring the project config' } }), null);
  assert.strictEqual(ev({ type: 'error', message: 'Codex is ignoring rules' }), null);
  assert.deepStrictEqual(ev({ type: 'error', message: 'stream disconnected' }), { kind: 'error', text: 'stream disconnected' });
  assert.deepStrictEqual(ev({ type: 'turn.failed', error: { message: 'usage limit reached' } }), { kind: 'failed', text: 'usage limit reached' });
  assert.deepStrictEqual(ev({ type: 'turn.failed' }), { kind: 'failed', text: 'turn failed' });
  assert.strictEqual(ev({ type: 'item.started', item: { type: 'mcp_tool_call' } }), null);
  assert.deepStrictEqual(ev({ type: 'item.started', item: { type: 'command_execution', command: 'npm test' } }), { kind: 'progress', text: 'running npm test' });
  assert.strictEqual(parseEvent('2026-11-03 WARN something on stderr'), null);
  assert.strictEqual(parseEvent(''), null);
  assert.strictEqual(parseEvent('42'), null);
});

test('unwrapShell shows the real command', () => {
  assert.strictEqual(unwrapShell('"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command \'Get-ChildItem\''), 'Get-ChildItem');
  assert.strictEqual(unwrapShell('powershell.exe -NoProfile -Command "npm test"'), 'npm test');
  assert.strictEqual(unwrapShell('cmd /c dir'), 'dir');
  assert.strictEqual(unwrapShell('git status'), 'git status');
});

test('validateAgentFolder refuses broad, system and missing folders', () => {
  const env = { WINDIR: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };
  const opts = { home: 'C:\\Users\\Ann', env, isDir: () => true };
  assert.strictEqual(validateAgentFolder('C:\\Users\\Ann\\proj', opts), null);
  assert.strictEqual(validateAgentFolder('D:\\work\\', opts), null);
  assert.match(validateAgentFolder('', opts), /no folder/);
  assert.match(validateAgentFolder(undefined, opts), /no folder/);
  assert.match(validateAgentFolder('proj', opts), /full path/);
  assert.match(validateAgentFolder('C:\\', opts), /drive/);
  assert.match(validateAgentFolder('d:', opts), /full path|drive/);
  assert.match(validateAgentFolder('D:\\', opts), /drive/);
  assert.match(validateAgentFolder('C:\\Users\\Ann', opts), /user folder/);
  assert.match(validateAgentFolder('c:\\users\\ann\\', opts), /user folder/);
  assert.match(validateAgentFolder('C:\\Users', opts), /contains your whole user folder/);
  assert.match(validateAgentFolder('C:\\Windows', opts), /Windows/);
  assert.match(validateAgentFolder('C:\\WINDOWS\\System32', opts), /Windows/);
  assert.match(validateAgentFolder('C:\\Program Files\\App', opts), /Program Files/);
  assert.match(validateAgentFolder('C:\\Program Files (x86)', opts), /Program Files/);
  assert.strictEqual(validateAgentFolder('C:\\Program Filesx', opts), null); // a prefix is not inside
  assert.match(validateAgentFolder('D:\\gone', { ...opts, isDir: () => false }), /does not exist/);
});

test('firstSentences keeps the first two', () => {
  assert.strictEqual(firstSentences('One. Two! Three? Four.'), 'One. Two!');
  assert.strictEqual(firstSentences('No terminator here'), 'No terminator here');
  assert.strictEqual(firstSentences('Renamed 3.5 files. Done.'), 'Renamed 3.5 files. Done.');
  assert.strictEqual(firstSentences(''), '');
});

const killed = [];
// A fake child process: tests write JSONL to stdout and end it with an exit code.
function fakeSpawn(children) {
  let pid = 1000;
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
const ok = ['{"type":"item.started","item":{"type":"command_execution","command":"npm test"}}', '{"type":"item.completed","item":{"type":"agent_message","text":"All tests pass. Nothing changed. Bye."}}', '{"type":"turn.completed","usage":{}}'];

test('AgentManager runs two at a time, queues the rest, strips API keys and reports done', async () => {
  const children = [], updates = [];
  process.env.OPENAI_API_KEY = 'sk-test'; process.env.CODEX_API_KEY = 'x';
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: pid => killed.push(pid) });
  m.on('update', u => updates.push(u));
  const ids = [1, 2, 3].map(i => m.start({ title: `t${i}`, instructions: 'do it', folder: 'D:\\w' }));
  delete process.env.OPENAI_API_KEY; delete process.env.CODEX_API_KEY;
  assert.strictEqual(children.length, 2);
  assert.deepStrictEqual(m.list().map(t => t.status), ['running', 'running', 'queued']);
  const c = children[0];
  assert.ok(!('OPENAI_API_KEY' in c.opts.env) && !('CODEX_API_KEY' in c.opts.env));
  assert.strictEqual(c.opts.windowsHide, true);
  assert.strictEqual(c.opts.cwd, 'D:\\w');
  assert.deepStrictEqual(c.args, buildExecArgs({ folder: 'D:\\w', network: false }));
  await tick();
  assert.match(c.stdinText, /Task: t1/);
  const edit = paths => JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: paths.map(p => ({ path: p, kind: 'update' })) } });
  c.finish(0, [edit(['a.js', 'b.js']), edit(['a.js']), ...ok]);
  await tick();
  const t1 = m.list().find(t => t.id === ids[0]);
  assert.strictEqual(t1.status, 'done');
  assert.strictEqual(t1.filesChanged, 2); // distinct paths
  assert.strictEqual(t1.summary, 'All tests pass. Nothing changed. Bye.');
  assert.ok(t1.endedAt >= t1.startedAt);
  assert.ok(updates.some(u => u.id === ids[0] && u.last === 'running npm test'));
  assert.strictEqual(children.length, 3); // the queued one started
  children[1].finish(1, []);
  children[2].finish(0, ['{"type":"turn.failed","error":{"message":"limit"}}']);
  await tick();
  assert.deepStrictEqual(m.list().map(t => t.status), ['done', 'failed', 'failed']);
  assert.match(m.list()[1].last, /code 1/);
  assert.match(m.list()[2].last, /limit/);
});

test('AgentManager: exit 0 without turn.completed fails, cancel of queued and running, keeps 20', async () => {
  const children = [];
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: pid => killed.push(pid), maxRunning: 1 });
  const a = m.start({ title: 'a', instructions: 'x', folder: 'D:\\w' });
  const b = m.start({ title: 'b', instructions: 'x', folder: 'D:\\w' });
  assert.strictEqual(m.cancel(b), true);
  assert.strictEqual(m.list()[1].status, 'cancelled');
  assert.strictEqual(m.cancel(b), false);
  children[0].finish(0, ['{"type":"item.completed","item":{"type":"agent_message","text":"hm"}}']);
  await tick();
  assert.strictEqual(m.list()[0].status, 'failed');
  assert.strictEqual(m.cancel(a), false);
  const m2 = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn([]), kill: () => {}, maxRunning: 0 });
  for (let i = 0; i < 25; i++) m2.cancel(m2.start({ title: `t${i}`, instructions: 'x', folder: 'D:\\w' }));
  assert.strictEqual(m2.list().length, 20);
  assert.strictEqual(m2.list().at(-1).title, 't24');
});

test('AgentManager times out and reports a missing codex as failed', async () => {
  const children = [];
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: pid => killed.push(pid), timeoutMs: 30 });
  m.start({ title: 'slow', instructions: 'x', folder: 'D:\\w' });
  await new Promise(r => setTimeout(r, 80));
  assert.strictEqual(m.list()[0].status, 'failed');
  assert.match(m.list()[0].last, /timed out/);
  assert.ok(killed.includes(children[0].pid)); // taskkill /T /F on the timed-out tree
  const m2 = new AgentManager({ exe: () => { throw new Error('Codex CLI not found'); } });
  m2.start({ title: 'x', instructions: 'x', folder: 'D:\\w' });
  assert.strictEqual(m2.list()[0].status, 'failed');
  assert.match(m2.list()[0].last, /not found/);
});

test('buildExecArgs keeps %TEMP% and /tmp out of the writable roots and skips the login shell', () => {
  const args = buildExecArgs({ folder: 'D:\\x' });
  for (const want of ['sandbox_workspace_write.exclude_tmpdir_env_var=true', 'sandbox_workspace_write.exclude_slash_tmp=true', 'allow_login_shell=false'])
    assert.strictEqual(args[args.indexOf(want) - 1], '-c', want);
  assert.strictEqual(args.at(-1), '-');
});

test('AgentManager passes only an allowlisted environment: no keys, tokens or secrets', () => {
  const children = [];
  const extra = { ANTHROPIC_API_KEY: 'a', OPEN_API_KEY: 'b', AURAFRIDAY_MCP_TOKEN: 'c', CLAUDE_CODE_MESSAGING_TOKEN: 'd', BUDDY_PROBE_PLAIN: 'e', MY_PASSWORD: 'f', OPENAI_BASE_URL: 'g', CODEX_HOME: 'C:\\ch' };
  Object.assign(process.env, extra);
  try {
    const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: () => {} });
    m.start({ title: 't', instructions: 'x', folder: 'D:\\w' });
    m.cancelAll(); // clears its 15-minute timer
  } finally { for (const k of Object.keys(extra)) delete process.env[k]; }
  const env = children[0].opts.env;
  for (const k of Object.keys(env)) assert.ok(!/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|BASE_URL/i.test(k), k);
  assert.ok(!('BUDDY_PROBE_PLAIN' in env));
  assert.strictEqual(env.CODEX_HOME, 'C:\\ch');
  assert.ok(Object.keys(env).some(k => /^path$/i.test(k)) && Object.keys(env).some(k => /^systemroot$/i.test(k)));
});

test('AgentManager.cancelAll never starts a queued task while quitting', () => {
  const children = [], kills = [];
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: pid => kills.push(pid) });
  for (const i of [1, 2, 3]) m.start({ title: `t${i}`, instructions: 'x', folder: 'D:\\w' });
  assert.strictEqual(children.length, 2);
  m.cancelAll();
  assert.strictEqual(children.length, 2);
  assert.deepStrictEqual(m.list().map(t => t.status), ['cancelled', 'cancelled', 'cancelled']);
  assert.deepStrictEqual(kills, children.map(c => c.pid));
});

test('validateAgentFolder checks where a junction or symlink really points', () => {
  const opts = { home: 'C:\\Users\\Ann', env: { WINDIR: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' }, isDir: () => true };
  const via = target => ({ ...opts, realpath: () => target });
  assert.match(validateAgentFolder('C:\\Documents and Settings', via('C:\\Users')), /links to C:\\Users: that folder contains your whole user folder/);
  assert.match(validateAgentFolder('D:\\link', via('C:\\Windows\\System32')), /Windows/);
  assert.match(validateAgentFolder('D:\\link', via('\\\\?\\C:\\')), /drive/);
  assert.strictEqual(validateAgentFolder('D:\\link', via('E:\\real\\proj')), null);
  assert.strictEqual(validateAgentFolder('D:\\proj', via('D:\\proj')), null);
});
