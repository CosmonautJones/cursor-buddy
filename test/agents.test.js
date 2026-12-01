const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { buildExecArgs, agentPrompt, parseEvent, unwrapShell, validateAgentFolder, allowedAgentFolder, firstSentences, relName, reviewIntent, agentIntent, statusSpeech, AgentManager } = require('../src/agents');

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
  assert.strictEqual(evs[4].kind, 'command'); // a finished command: evidence for the review, not a progress line
  assert.strictEqual(evs[4].exit, 0);
  assert.match(evs[4].command, /^New-Item -ItemType File/);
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

test('allowedAgentFolder: only folders in the user list, and those still pass the blocklist', () => {
  const env = { WINDIR: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' };
  const opts = { home: 'C:\\Users\\Ann', env, protect: ['C:\\Users\\Ann\\AppData\\Roaming\\cursor-buddy'], isDir: () => true };
  const allowed = ['D:\\work', 'C:\\Users\\Ann\\proj\\', 'C:\\Windows\\Temp', 'C:\\Users\\Ann\\AppData\\Roaming'];
  assert.strictEqual(allowedAgentFolder('D:\\work', allowed, opts), null);
  assert.strictEqual(allowedAgentFolder('d:\\WORK\\', allowed, opts), null); // case and trailing slash
  assert.strictEqual(allowedAgentFolder('C:\\Users\\Ann\\proj', allowed, opts), null);
  assert.match(allowedAgentFolder('D:\\other', allowed, opts), /not one of your agent folders/);
  assert.match(allowedAgentFolder('D:\\work\\sub', allowed, opts), /not one of your agent folders/); // no subfolder by prefix
  assert.match(allowedAgentFolder('D:\\work', [], opts), /not one of your agent folders/); // removed: a retry can't start
  // A blocked folder stays blocked even when a hand-edited settings.json lists it.
  assert.match(allowedAgentFolder('C:\\Windows\\Temp', allowed, opts), /Windows/);
  assert.match(allowedAgentFolder('C:\\Users\\Ann\\AppData\\Roaming', allowed, opts), /agents must not change/);
  assert.match(allowedAgentFolder('D:\\work', allowed, { ...opts, isDir: () => false }), /does not exist/);
  assert.match(allowedAgentFolder('', allowed, opts), /no folder/);
  assert.match(allowedAgentFolder('D:\\work', [7, null, ''], opts), /not one of your agent folders/);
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
  const ids = [1, 2, 3].map(i => m.start({ title: `t${i}`, instructions: 'do it', folder: `D:\\w${i}` })); // separate folders: in-place tasks in one folder take turns
  delete process.env.OPENAI_API_KEY; delete process.env.CODEX_API_KEY;
  assert.strictEqual(children.length, 2);
  assert.deepStrictEqual(m.list().map(t => t.status), ['running', 'running', 'queued']);
  const c = children[0];
  assert.ok(!('OPENAI_API_KEY' in c.opts.env) && !('CODEX_API_KEY' in c.opts.env));
  assert.strictEqual(c.opts.windowsHide, true);
  assert.strictEqual(c.opts.cwd, 'D:\\w1');
  assert.deepStrictEqual(c.args, buildExecArgs({ folder: 'D:\\w1', network: false }));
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
  // Windows always has SystemRoot; set it elsewhere (Linux/macOS CI) so the allowlist is checked the same way.
  if (!Object.keys(process.env).some(k => /^systemroot$/i.test(k))) extra.SystemRoot = 'C:\\Windows';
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

test('AgentManager.cancelQueued: Look only stops queued tasks from starting, running ones carry on', async () => {
  const children = [];
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: () => {}, maxRunning: 1 });
  m.start({ title: 'one', instructions: 'x', folder: 'D:\\w' });
  m.start({ title: 'two', instructions: 'x', folder: 'D:\\w' });
  assert.deepStrictEqual(m.cancelQueued().map(t => t.title), ['two']);
  children[0].finish(0, ok);
  await tick();
  assert.strictEqual(children.length, 1); // 'two' never spawned
  assert.deepStrictEqual(m.list().map(t => t.status), ['done', 'cancelled']);
  assert.deepStrictEqual(m.cancelQueued(), []);
});

test('AgentManager.cancelAll never starts a queued task while quitting', () => {
  const children = [], kills = [];
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: pid => kills.push(pid) });
  for (const i of [1, 2, 3]) m.start({ title: `t${i}`, instructions: 'x', folder: `D:\\w${i}` });
  assert.strictEqual(children.length, 2);
  m.cancelAll();
  assert.strictEqual(children.length, 2);
  assert.deepStrictEqual(m.list().map(t => t.status), ['cancelled', 'cancelled', 'cancelled']);
  assert.deepStrictEqual(kills, children.map(c => c.pid));
});

test('validateAgentFolder refuses folders inside or around Buddy state, the vault and Codex home', () => {
  const protect = ['C:\\Users\\Ann\\AppData\\Roaming\\cursor-buddy', 'C:\\Users\\Ann\\Documents\\Agent Collaboration Vault', 'C:\\Users\\Ann\\.codex', null];
  const opts = { home: 'C:\\Users\\Ann', env: {}, protect, isDir: () => true };
  for (const p of [...protect.slice(0, 3), 'C:\\Users\\Ann\\Documents', 'C:\\Users\\Ann\\AppData\\Roaming', 'C:\\Users\\Ann\\AppData',
    'C:\\Users\\Ann\\Documents\\Agent Collaboration Vault\\02-Shared Work', 'c:\\users\\ann\\.codex\\sessions\\', 'C:\\Users\\Ann\\AppData\\Roaming\\cursor-buddy\\events']) {
    assert.match(validateAgentFolder(p, opts), /agents must not change/, p);
  }
  assert.strictEqual(validateAgentFolder('C:\\Users\\Ann\\Documents\\proj', opts), null);
  assert.strictEqual(validateAgentFolder('C:\\Users\\Ann\\.codexer', opts), null); // a prefix is not inside
  assert.match(validateAgentFolder('D:\\link', { ...opts, realpath: () => 'C:\\Users\\Ann\\.codex' }), /links to .*agents must not change/);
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

test('AgentManager is backend-agnostic: exe, args, env, prompt and events all come from the backend', async () => {
  const children = [], seen = [];
  const backend = {
    id: 'fake',
    exe: () => 'fake-cli.exe',
    args: task => ['run', '--dir', task.folder],
    env: env => ({ ONLY: 'this', PATH: env.PATH || '' }),
    prompt: task => `do: ${task.instructions}`,
    parseEvent: line => { seen.push(line); const i = line.indexOf(':'), kind = line.slice(0, i), text = line.slice(i + 1); return kind === 'files' ? { kind: 'progress', text: 'edited', files: text.split(',') } : { kind, text }; },
  };
  const m = new AgentManager({ backend, spawnFn: fakeSpawn(children), kill: () => {} });
  const id = m.start({ title: 'x', instructions: 'the thing', folder: 'D:\\w' });
  const c = children[0];
  assert.strictEqual(c.exe, 'fake-cli.exe');
  assert.deepStrictEqual(c.args, ['run', '--dir', 'D:\\w']);
  assert.deepStrictEqual(Object.keys(c.opts.env).sort(), ['ONLY', 'PATH']);
  await tick();
  assert.strictEqual(c.stdinText, 'do: the thing');
  c.finish(0, ['progress:working', 'files:D:\\w\\src\\a.js,b.txt', 'message:Did it.', 'done:']);
  await tick();
  const t = m.list().find(x => x.id === id);
  assert.deepStrictEqual([t.status, t.summary, t.backend, t.files], ['done', 'Did it.', 'fake', ['src\\a.js', 'b.txt']]);
  assert.strictEqual(seen.length, 4);
  assert.strictEqual(new AgentManager({ exe: () => 'c', spawnFn: fakeSpawn([]) }).backend.id, 'codex');
});

test('AgentManager persists tasks; queued and running ones load as cancelled', async () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cb-agents-')), file = path.join(dir, 'agents.json');
  try {
    const children = [];
    const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: () => {}, file, maxRunning: 1 });
    const a = m.start({ title: 'one', instructions: 'first', folder: 'D:\\w', network: true });
    m.start({ title: 'two', instructions: 'second', folder: 'D:\\w' });
    children[0].finish(0, [JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'D:\\w\\x.txt' }] } }), ...ok]);
    await tick();
    m.start({ title: 'three', instructions: 'third', folder: 'D:\\w' }); // queued behind 'two'
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepStrictEqual(saved.tasks.map(t => t.status), ['done', 'running', 'queued']);
    assert.ok(!('child' in saved.tasks[0]) && !('timer' in saved.tasks[0]));
    // A new run (Buddy restarted without cancelAll, e.g. a crash): nothing from before is still running.
    const m2 = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn([]), kill: () => {}, file });
    const list = m2.list();
    assert.deepStrictEqual(list.map(t => [t.title, t.status]), [['one', 'done'], ['two', 'cancelled'], ['three', 'cancelled']]);
    assert.strictEqual(list[1].last, 'Buddy was closed');
    assert.deepStrictEqual(list[0].files, ['x.txt']);
    assert.strictEqual(list[0].summary, 'All tests pass. Nothing changed. Bye.');
    assert.deepStrictEqual(m2.get(a), { ...list[0], instructions: 'first', network: true, effort: '', commands: [] });
    assert.strictEqual(m2.get('nope'), null);
    assert.strictEqual(m2.start({ title: 'four', instructions: 'x', folder: 'D:\\w' }), 'a4'); // ids keep counting
    m2.cancelAll(); m.cancelAll();
    assert.deepStrictEqual(new AgentManager({ file: path.join(dir, 'missing.json') }).list(), []);
    fs.writeFileSync(path.join(dir, 'bad.json'), '{not json');
    assert.deepStrictEqual(new AgentManager({ file: path.join(dir, 'bad.json') }).list(), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('AgentManager.setMaxRunning applies live', () => {
  const children = [];
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: () => {}, maxRunning: 1 });
  for (const i of [1, 2, 3]) m.start({ title: `t${i}`, instructions: 'x', folder: `D:\\w${i}` });
  assert.strictEqual(children.length, 1);
  m.setMaxRunning(3);
  assert.strictEqual(children.length, 3);
  m.cancelAll();
});

test('relName and reviewIntent', () => {
  assert.strictEqual(relName('D:\\w', 'D:\\w\\src\\a.js'), 'src\\a.js');
  assert.strictEqual(relName('D:\\w\\', 'd:\\w\\b.txt'), 'b.txt');
  assert.strictEqual(relName('D:\\w', 'E:\\other\\c.txt'), 'c.txt');
  assert.strictEqual(relName('D:\\w', './rel/d.md'), 'rel/d.md');
  for (const t of ["review the last agent's diff", 'Review the agents changes please', "can you review the agent's work", 'what did the agent change?', 'review the diff'])
    assert.ok(reviewIntent(t), t);
  for (const t of ['review my email', 'start an agent to fix the tests', 'what is a diff', ''])
    assert.ok(!reviewIntent(t), t);
});

test('gitDiff runs only read-only git commands; reviewText truncates to 8 KB or lists files', async () => {
  const { gitDiff, reviewText } = require('../src/agents');
  const calls = [];
  const repo = args => { calls.push(args); const sub = args[3]; return Promise.resolve(sub === 'rev-parse' ? 'true\n' : sub === 'ls-files' ? 'new.txt\n' : args.includes('--stat') ? ' a.js | 2 +-\n' : 'diff --git a/a.js b/a.js\n-old\n+new\n'); };
  const d = await gitDiff('D:\\w', repo);
  assert.match(d, /^git diff --stat:\na\.js \| 2 \+-\n\nNew files not yet in git:\nnew\.txt\n\ngit diff:\ndiff --git/);
  for (const a of calls) {
    assert.deepStrictEqual(a.slice(0, 3), ['--no-optional-locks', '-C', 'D:\\w']);
    assert.ok(['rev-parse', 'diff', 'ls-files'].includes(a[3]), a.join(' '));
  }
  assert.strictEqual(await gitDiff('D:\\w', () => Promise.reject(new Error('not a git repository'))), null);
  assert.strictEqual(await gitDiff('D:\\w', args => Promise.resolve(args[3] === 'rev-parse' ? 'true' : '')), 'git shows no changes');
  const t = { title: 'fix tests', status: 'done', summary: 'Fixed it.', files: ['a.js', 'b.js'] };
  assert.match(reviewText(t, null), /not a git repository\. Files the agent changed:\na\.js\nb\.js$/);
  const long = reviewText(t, 'x'.repeat(20000));
  assert.match(long, /^Review what the background agent changed for the task "fix tests" \(done\)\.\nIts summary: Fixed it\.\n\n/);
  assert.match(long, /… \(truncated at 8 KB: review what is shown\)$/);
  assert.ok(long.length < 8300);
  // The goal, Buddy's check and the commands go in, so the review judges the change against what was asked.
  const full = reviewText({ ...t, instructions: 'make the sum tests pass', review: { verdict: 'check', gaps: ['The last test run ran no tests (npm test -- --grep x), so it proves nothing.'] },
    commands: [{ command: 'npm test -- --grep x', exit: 0, tests: { total: 0, failed: 0 } }] }, 'git diff:\n+x');
  assert.match(full, /^Review what .*\nWhat it was asked to do: make the sum tests pass\nIts summary: Fixed it\.\nBuddy's evidence check found:\n- The last test run ran no tests .*\nCommands it ran \(newest last\):\n- npm test -- --grep x -> exit 0 \(0 tests, 0 failed\)\n\ngit diff:\n\+x$/);
});

test('buildExecArgs: -m and model_reasoning_effort only with both values, before the stdin dash', () => {
  const args = buildExecArgs({ folder: 'D:\\x', model: 'gpt-6-astra', effort: 'high' });
  assert.strictEqual(args[args.indexOf('-m') + 1], 'gpt-6-astra');
  assert.ok(args.includes('model_reasoning_effort="high"'));
  assert.strictEqual(args.at(-1), '-');
  assert.ok(args.indexOf('-m') < args.length - 1);
  for (const partial of [{ model: 'gpt-6-astra' }, { effort: 'high' }, { model: '', effort: '' }, {}]) {
    const a = buildExecArgs({ folder: 'D:\\x', ...partial });
    assert.ok(!a.includes('-m') && !a.some(x => /model_reasoning_effort/.test(x)), JSON.stringify(partial));
  }
  for (const a of buildExecArgs({ folder: 'D:\\x', network: true, model: 'gpt-6-astra', effort: 'high' })) assert.ok(!/danger|bypass|service_tier/i.test(a), a);
});

test('AgentManager: the frozen tier, model and effort reach codex exec and persist', async () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cb-agents-')), file = path.join(dir, 'agents.json');
  const children = [];
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: () => {}, file });
  try {
    const id = m.start({ title: 'Refactor', instructions: 'x', folder: 'D:\\w', tier: 'deep', model: 'gpt-6-astra', effort: 'high' });
    m.start({ title: 'Plain', instructions: 'y', folder: 'D:\\w2' });
    assert.strictEqual(children[0].args[children[0].args.indexOf('-m') + 1], 'gpt-6-astra');
    assert.ok(children[0].args.includes('model_reasoning_effort="high"'));
    assert.ok(!children[1].args.includes('-m'));
    assert.deepStrictEqual(m.list().map(t => [t.tier, t.model]), [['deep', 'gpt-6-astra'], ['standard', '']]);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).tasks[0];
    assert.deepStrictEqual([saved.tier, saved.model, saved.effort], ['deep', 'gpt-6-astra', 'high']);
    const again = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn([]), kill: () => {}, file }).get(id);
    assert.deepStrictEqual([again.tier, again.model, again.effort], ['deep', 'gpt-6-astra', 'high']);
  } finally { m.cancelAll(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('AgentManager: a task with a worktree runs there, keeps it across a restart, and records the decision', async () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'buddy-agents-wt-')), file = path.join(dir, 'agents.json');
  const children = [];
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: () => {}, file });
  try {
    const worktree = { repo: String.raw`D:\proj`, worktree: String.raw`E:\wt\proj-a1`, workdir: String.raw`E:\wt\proj-a1\app`, branch: 'buddy/a1-x', base: 'abc' };
    assert.strictEqual(m.nextId(), 'a1');
    const id = m.start({ title: 'fix it', instructions: 'do it', folder: String.raw`D:\proj\app`, worktree });
    const c = children[0];
    assert.strictEqual(c.opts.cwd, worktree.workdir);
    assert.deepStrictEqual(c.args, buildExecArgs({ folder: worktree.workdir, network: false }));
    assert.ok(c.stdinText.includes(`Work only inside this folder: ${worktree.workdir}.`));
    const change = JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: `${worktree.workdir}\\x.js` }] } });
    c.finish(0, [change, ...ok]);
    await tick();
    const t = m.get(id);
    assert.deepStrictEqual([t.status, t.folder, t.files, t.worktree.branch, t.resolved], ['done', String.raw`D:\proj\app`, ['x.js'], 'buddy/a1-x', '']);
    t.worktree.branch = 'mutated'; // a view, never the task itself
    m.resolve(id, 'merged');
    const again = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn([]), kill: () => {}, file }).get(id);
    assert.deepStrictEqual([again.worktree.branch, again.resolved], ['buddy/a1-x', 'merged']);
  } finally { m.cancelAll(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('agentIntent: "merge it" / "discard it" only while a result is recent; naming the agent always works', () => {
  for (const t of ['merge it', 'Merge it.', 'go ahead and merge it', 'apply the changes']) assert.strictEqual(agentIntent(t, { recent: true }), 'merge', t);
  for (const t of ['discard it', 'throw it away', 'scrap that']) assert.strictEqual(agentIntent(t, { recent: true }), 'discard', t);
  for (const t of ['merge it', 'discard it']) assert.strictEqual(agentIntent(t), null, t);
  assert.strictEqual(agentIntent("merge the agent's changes"), 'merge');
  assert.strictEqual(agentIntent("discard the agent's work"), 'discard');
  for (const t of ["how's the agent going?", 'what are the agents doing', 'is the task done yet', 'agent status']) assert.strictEqual(agentIntent(t), 'status', t);
  for (const t of ['merge these cells', 'keep it', 'delete that', 'what is this agent setting?']) assert.strictEqual(agentIntent(t, { recent: true }), null, t);
});

test('statusSpeech: running tasks with minutes and last line, queued count, one waiting for a decision', () => {
  const now = 10 * 60_000;
  const list = [
    { title: 'Fix tests', status: 'running', startedAt: now - 4 * 60_000, last: 'running npm test' },
    { title: 'Rename photos', status: 'queued' },
    { title: 'Clean CSVs', status: 'done', worktree: { branch: 'b' }, resolved: '' },
    { title: 'Old', status: 'done', worktree: { branch: 'c' }, resolved: 'merged' },
  ];
  assert.strictEqual(statusSpeech(list, now), 'Fix tests: 4 minutes in, running npm test. 1 queued. Clean CSVs is done and waiting for you: say merge it or discard it.');
  assert.strictEqual(statusSpeech([], now), 'No agents are running.');
});

test('AgentManager keeps finished commands with exit codes as evidence, stores a review and persists both', async () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cb-agents-')), file = path.join(dir, 'agents.json');
  const children = [];
  const m = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: () => {}, file });
  const id = m.start({ title: 'fix tests', instructions: 'make the tests pass', folder: 'D:\\w', followUpOf: 'a0' });
  const cmd = (command, exit) => JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command, exit_code: exit, status: 'completed' } });
  children[0].finish(0, [cmd('npm test', 1), cmd('npm test', 0), ...ok]);
  await tick();
  const t = m.get(id);
  assert.deepStrictEqual(t.commands, [{ command: 'npm test', exit: 1 }, { command: 'npm test', exit: 0 }]);
  assert.strictEqual(t.last, 'All tests pass. Nothing changed. Bye.'); // commands never replace the last line
  assert.strictEqual(t.followUpOf, 'a0');
  assert.ok(!('commands' in m.list()[0])); // the board view stays small
  m.setReview(id, { verdict: 'check', gaps: ['x'], checked: [] });
  assert.deepStrictEqual(m.list()[0].review.gaps, ['x']);
  const again = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn([]), kill: () => {}, file });
  assert.strictEqual(again.get(id).review.verdict, 'check');
  assert.strictEqual(again.get(id).commands.length, 2);
  assert.strictEqual(again.get(id).followUpOf, 'a0');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('agentIntent: "follow up" only while a result is recent; naming the agent always works', () => {
  assert.strictEqual(agentIntent('follow up', { recent: true }), 'followup');
  assert.strictEqual(agentIntent('Okay, send it back.', { recent: true }), 'followup');
  assert.strictEqual(agentIntent('follow up', { recent: false }), null);
  assert.strictEqual(agentIntent('have the agent follow up on that'), 'followup');
  assert.strictEqual(agentIntent('follow up with Sam about the invoice'), null);
});
