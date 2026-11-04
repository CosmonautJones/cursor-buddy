const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const V = require('../src/vault');

const tmp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-vault-')));
function skeleton() {
  const root = tmp();
  for (const d of ['00-Start Here', '02-Shared Work/Handoffs', '04-Memory', '10-Map', '.obsidian']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(path.join(root, '00-Start Here/Shared Agent Brain.md'), '# Shared Agent Brain\n');
  fs.writeFileSync(path.join(root, '00-Start Here/Current Context.md'), '---\nowner: coordinator\n---\n# Current Context\n- Groundlink is active\n');
  return root;
}

test('resolveVault: explicit path needs 00-Start Here; empty auto-detects under Documents', () => {
  const root = skeleton();
  assert.strictEqual(V.resolveVault(root, {}), path.resolve(root));
  assert.strictEqual(V.resolveVault(path.join(root, '04-Memory'), {}), null);
  const home = tmp(), auto = path.join(home, 'Documents', 'Agent Collaboration Vault');
  assert.strictEqual(V.resolveVault('', { home }), null);
  fs.mkdirSync(path.join(auto, '00-Start Here'), { recursive: true });
  assert.strictEqual(V.resolveVault('', { home }), null); // the folder alone is not enough
  fs.writeFileSync(path.join(auto, '00-Start Here/Shared Agent Brain.md'), 'x');
  assert.strictEqual(V.resolveVault('', { home }), auto);
  assert.strictEqual(V.resolveVault('', { home: 'C:\\h', exists: p => p.endsWith('Shared Agent Brain.md') }), path.join('C:\\h', 'Documents', 'Agent Collaboration Vault'));
});

test('safePath: allows notes inside the vault, including folders that do not exist yet', () => {
  const root = skeleton();
  assert.strictEqual(V.safePath(root, '02-Shared Work/Handoffs/a.md'), path.join(root, '02-Shared Work', 'Handoffs', 'a.md'));
  assert.strictEqual(V.safePath(root, '02-Shared Work\\Projects\\Cursor Buddy\\p.md'), path.join(root, '02-Shared Work', 'Projects', 'Cursor Buddy', 'p.md'));
  assert.strictEqual(V.safePath(root, '03-Reference/x.md'), path.join(root, '03-Reference', 'x.md'));
});

test('safePath: refuses traversal, absolute paths, streams, generated folders and .obsidian', () => {
  const root = skeleton();
  for (const rel of ['../x.md', '02-Shared Work/../../x.md', '02-Shared Work/Handoffs/..', 'C:\\Windows\\x.md', 'c:x.md', '/etc/x', '\\\\server\\share\\x',
    '04-Memory/x.md', '10-Map/MAP.md', '06-Cursor-Rules/r.md', '09-Capabilities/c.md', '.obsidian/app.json', '02-Shared Work/.obsidian/x', '02-Shared Work/a.md:evil', '', '  ']) {
    assert.throws(() => V.safePath(root, rel), { code: 'VAULT_PATH' }, rel);
  }
  // 01-…03- and 11-… are not generated
  assert.ok(V.safePath(root, '01-Registry/x.md'));
});

test('safePath: a junction that points out of the vault is refused, one into a generated folder too', () => {
  const root = skeleton(), outside = tmp();
  fs.symlinkSync(outside, path.join(root, '02-Shared Work', 'escape'), 'junction');
  assert.throws(() => V.safePath(root, '02-Shared Work/escape/x.md'), /outside the vault/);
  fs.symlinkSync(path.join(root, '04-Memory'), path.join(root, '02-Shared Work', 'mem'), 'junction');
  assert.throws(() => V.safePath(root, '02-Shared Work/mem/x.md'), /generated folder/);
  // a vault root reached through a junction still works
  const link = path.join(tmp(), 'vault-link');
  fs.symlinkSync(root, link, 'junction');
  assert.strictEqual(V.safePath(link, '02-Shared Work/Handoffs/a.md'), path.join(root, '02-Shared Work', 'Handoffs', 'a.md'));
});

test('looksSecret / sanitizeText: secret-looking lines are dropped, the rest kept', () => {
  const secrets = [
    'my key is sk-proj-abcdefghijklmnop1234', 'ghp_abcdefghijklmnopqrstuvwxyz0123', 'github_pat_11ABCDEFG0123456789_abc',
    'AKIAIOSFODNN7EXAMPLE', 'xoxb-1234567890-abcdefgh', '-----BEGIN OPENSSH PRIVATE KEY-----', 'password: hunter2', 'API_KEY=abc',
    'Api-Key : x', 'token=abc', 'commit 3c20a7f806d98a943d9d5160c5939c0654d949aa', 'aGVsbG8gd29ybGQgdGhpcyBpcyBhIGxvbmcgYmFzZTY0IFN0cmluZw12',
    'card 4111 1111 1111 1111', '4111-1111-1111-1111', 'secret: the code',
  ];
  for (const s of secrets) assert.ok(V.looksSecret(s), s);
  const fine = ['I prefer dark mode', 'my token budget is fine', 'C:/Users/Travis/Desktop/Projects/cursor-buddy/src/vault.js', 'call 555 123 4567',
    'order 1234567890123 shipped', 'state-of-the-art-and-very-long-hyphenated-phrase-here', 'the password manager is 1Password'];
  for (const s of fine) assert.ok(!V.looksSecret(s), s);
  assert.strictEqual(V.sanitizeText('keep this\nsk-abcdefghijklmnop123\nand this'), 'keep this\nand this');
  assert.strictEqual(V.sanitizeText('a\u0000b\u0007c\r\nd'), 'abc\nd');
  assert.strictEqual(V.sanitizeText('see [[04-Memory/x|y]] now'), 'see 04-Memory/x|y now');
  assert.strictEqual(V.sanitizeText('x'.repeat(50), 10), `${'x'.repeat(9)}…`);
  assert.strictEqual(V.sanitizeText(null), '');
});

test('noteName and uniqueName', () => {
  const d = new Date(2026, 10, 3, 9, 5);
  assert.strictEqual(V.noteName(d, 'session'), '2026-11-03 0905 Cursor Buddy - session.md');
  assert.strictEqual(V.noteName(d, 'agent: fix <tests>/now?'), '2026-11-03 0905 Cursor Buddy - agent fix testsnow.md');
  assert.strictEqual(V.noteName(d, '...'), '2026-11-03 0905 Cursor Buddy - session.md');
  const taken = new Set(['a.md', 'a (2).md'].map(n => path.join('D', n)));
  assert.strictEqual(V.uniqueName('D', 'b.md', p => taken.has(p)), 'b.md');
  assert.strictEqual(V.uniqueName('D', 'a.md', p => taken.has(p)), 'a (3).md');
});

test('rememberIntent', () => {
  const cases = {
    'Remember that my standup is at 9:30.': 'my standup is at 9:30',
    'hey buddy, remember that I use Cascadia Mono': 'I use Cascadia Mono',
    'remember my car is the blue one': 'my car is the blue one',
    "Don't forget that the report is due Friday!": 'the report is due Friday',
    'do not forget the dentist on Monday': 'the dentist on Monday',
    'Note that prod deploys happen on Tuesdays': 'prod deploys happen on Tuesdays',
    'Please remember, I prefer short answers': 'I prefer short answers',
  };
  for (const [text, fact] of Object.entries(cases)) assert.strictEqual(V.rememberIntent(text), fact, text);
  for (const text of ['remember when we fixed that?', 'what do you remember', 'remember what I said', 'what is on screen', 'remember that', 'I remember that one', '', null]) {
    assert.strictEqual(V.rememberIntent(text), null, String(text));
  }
});

test('memoryBlock: framed as notes, frontmatter stripped, truncated at line boundaries', () => {
  assert.strictEqual(V.memoryBlock('', ''), '');
  const profile = `---\ntype: agent-profile\n---\n# P\n## Facts\n${Array.from({ length: 200 }, (_, i) => `- 2026-11-0${i % 9 + 1}: fact ${i}`).join('\n')}`;
  const b = V.memoryBlock(profile, '# Current Context\n- one\n', { profileMax: 100, contextMax: 1200 });
  assert.ok(b.startsWith(V.MEMORY_HEADER));
  assert.ok(!b.includes('type: agent-profile'));
  const p = b.split('## Buddy profile\n')[1].split('\n\n## Current context')[0];
  assert.ok(p.length <= 102, p.length);
  assert.ok(p.endsWith('\n…'));
  for (const line of p.split('\n').slice(0, -1)) assert.ok(/^(# P|## Facts|- 2026-11-0\d: fact \d+)$/.test(line), line); // no half lines
  assert.ok(b.includes('## Current context (shared, read only)\n# Current Context\n- one'));
  assert.ok(!V.memoryBlock('', 'ctx').includes('Buddy profile'));
});

test('sessionNote: Handoff Template shape, sanitized fields', () => {
  const note = V.sessionNote({
    start: new Date(2026, 10, 3, 9, 0), end: new Date(2026, 10, 3, 9, 42), model: 'gpt-6-luna',
    summary: 'Helped tidy a spreadsheet.\nsk-abcdefghijklmnop1234', decisions: ['Use [[dark]] mode', 'password=x'], followUps: [], extraLines: ['Counts: 3 questions.'],
  });
  assert.match(note, /^---\ntype: ai-handoff\ncreated: 2026-11-03 09:42 UTC[+-]\d\d:\d\d\nagent: Cursor Buddy\nmodel: gpt-6-luna\nproject: Cursor Buddy\nstatus: completed\n---\n/);
  for (const h of ['## Scope', '## Actions and artifacts', '## Decisions and risks', '## Next authorized action', '## Canonical links']) assert.ok(note.includes(h), h);
  assert.ok(note.includes('- Done: Helped tidy a spreadsheet.'));
  assert.ok(!note.includes('sk-abc') && !note.includes('password=') && !note.includes('[[dark]]'));
  assert.ok(note.includes('- Use dark mode') && note.includes('- Counts: 3 questions.') && note.includes('- None.'));
  assert.ok(note.includes('[[00-Start Here/Shared Agent Brain|Shared Agent Brain]]'));
});

test('summary prompt, parse and fallback', () => {
  const counts = { turns: 2, actions: 1, agents: 0, lessons: 0 };
  const p = V.summaryPrompt([{ user: 'what is this', assistant: 'a chart' }, { user: 'x'.repeat(500), assistant: '' }], counts);
  assert.ok(p.includes('JSON only') && p.includes('Counts: 2 questions, 1 screen actions, 0 agent tasks, 0 lessons.') && p.includes('- user: what is this'));
  assert.ok(!p.includes('x'.repeat(201)));
  assert.deepStrictEqual(V.parseSummary('Sure! {"summary":"Did a thing","decisions":["a",3,""],"followUps":["b"]} done'), { summary: 'Did a thing', decisions: ['a'], followUps: ['b'] });
  assert.strictEqual(V.parseSummary('no json'), null);
  assert.strictEqual(V.parseSummary('{"summary":""}'), null);
  assert.strictEqual(V.parseSummary('{bad'), null);
  assert.match(V.fallbackSummary(counts).summary, /^Session with 2 questions, 1 screen actions, 0 agent tasks, 0 lessons \(automatic/);
});

test('remember and writeSession: profile created once, facts appended, secrets refused, notes never overwritten', () => {
  const root = skeleton(), now = new Date(2026, 10, 3, 10, 15);
  const before = fs.readFileSync(path.join(root, '00-Start Here/Current Context.md'));
  assert.deepStrictEqual(V.remember(root, 'my standup is at 9:30', now), { ok: true, fact: 'my standup is at 9:30' });
  assert.deepStrictEqual(V.remember(root, 'the key is sk-abcdefghijklmnop1234', now), { ok: false, why: 'secret' });
  assert.deepStrictEqual(V.remember(root, '[[ ]]', now), { ok: false, why: 'empty' });
  fs.appendFileSync(path.join(root, V.PROFILE_NOTE), '- hand-edited line without newline');
  V.remember(root, 'I like [[links]]', now);
  const profile = fs.readFileSync(path.join(root, V.PROFILE_NOTE), 'utf8');
  assert.match(profile, /^---\ntype: agent-profile\nowner: cursor-buddy\n/);
  assert.ok(profile.includes('## Facts\n- 2026-11-03: my standup is at 9:30\n- hand-edited line without newline\n- 2026-11-03: I like links\n'));
  assert.ok(!profile.includes('sk-'));
  V.ensureProfile(root, now); // existing profile untouched
  assert.strictEqual(fs.readFileSync(path.join(root, V.PROFILE_NOTE), 'utf8'), profile);
  const { profile: p, context } = V.readMemory(root);
  assert.strictEqual(p, profile);
  assert.ok(context.includes('Groundlink'));

  const a = V.writeSession(root, 'one', now), b = V.writeSession(root, 'two', now);
  assert.strictEqual(a, '2026-11-03 1015 Cursor Buddy - session.md');
  assert.strictEqual(b, '2026-11-03 1015 Cursor Buddy - session (2).md');
  assert.strictEqual(fs.readFileSync(path.join(root, V.HANDOFFS, a), 'utf8'), 'one');
  assert.deepStrictEqual(fs.readFileSync(path.join(root, '00-Start Here/Current Context.md')), before);
  assert.deepStrictEqual(fs.readdirSync(path.join(root, '04-Memory')), []);
});

test('agentNote: Handoff Template shape, folder name only, sanitized, written with wx; agentHandoffs reads them back', () => {
  const root = skeleton();
  const end = new Date(2026, 10, 4, 14, 5);
  const task = {
    id: 'a1', title: 'fix [[tests]]', folder: 'D:\\code\\my app\\', status: 'done', startedAt: end.getTime() - 83_000, endedAt: end.getTime(),
    summary: 'Fixed two failing tests.\nAPI_KEY=sk-abcdefghijklmnop1234', files: ['src\\a.js', 'test\\a.test.js'], filesChanged: 2, backend: 'codex', last: 'done',
  };
  const note = V.agentNote(task);
  for (const want of ['type: ai-handoff', 'agent: Cursor Buddy (codex exec)', 'project: Cursor Buddy', 'status: completed', '# Cursor Buddy — Agent task — fix tests',
    '- Work folder: my app', '- Duration: 1m 23s', '- Files changed (2): src\\a.js, test\\a.test.js', '- Summary: Fixed two failing tests.', '- Next: review the changes in my app', '## Scope', '## Next authorized action'])
    assert.ok(note.includes(want), want);
  assert.ok(!note.includes('D:\\code') && !note.includes('sk-abc') && !note.includes('[[tests'), 'no path, secret or injected link');
  const failed = V.agentNote({ ...task, status: 'failed', last: 'failed: usage limit reached', summary: '', files: [] });
  assert.match(failed, /status: failed/);
  assert.match(failed, /- Problem: failed: usage limit reached/);
  assert.match(failed, /- Files changed \(2\): none reported/);
  assert.match(V.agentNote({ ...task, status: 'cancelled', backend: 'claude' }), /agent: Cursor Buddy \(claude\)\n.*\n.*\nstatus: cancelled/);

  const name = V.writeAgentNote(root, task);
  assert.strictEqual(name, '2026-11-04 1405 Cursor Buddy - agent fix tests.md');
  assert.strictEqual(fs.readFileSync(path.join(root, '02-Shared Work/Handoffs', name), 'utf8'), note);
  const again = V.writeAgentNote(root, { ...task, status: 'failed', last: 'failed: usage limit reached', summary: '', files: [] });
  assert.strictEqual(again, '2026-11-04 1405 Cursor Buddy - agent fix tests (2).md'); // a second note never overwrites the first
  V.writeSession(root, V.agentNote({ ...task, title: 'other folder', folder: 'D:\\elsewhere' }), new Date(2026, 10, 4, 15, 0), 'agent other folder');
  fs.writeFileSync(path.join(root, '02-Shared Work/Handoffs/2026-11-04 1600 Claude Code - agent work.md'), '# not ours');
  const back = V.agentHandoffs(root, 'D:\\code\\My App');
  assert.strictEqual(back.length, 2);
  assert.match(back[0].title, /^2026-11-04 14:05 fix tests \((failed|done)\)$/);
  assert.deepStrictEqual(V.agentHandoffs(root, 'D:\\code\\my app').find(h => /done/.test(h.title)).lines, ['Fixed two failing tests.', 'Files changed (2): src\\a.js, test\\a.test.js']);
  assert.strictEqual(V.agentHandoffs(root, 'D:\\code\\my app', 1).length, 1);
  assert.deepStrictEqual(V.agentHandoffs(root, ''), []);
  assert.deepStrictEqual(V.agentHandoffs(path.join(root, 'missing'), 'my app'), []);
  assert.strictEqual(V.parseAgentNote('# something else'), null);
  fs.rmSync(root, { recursive: true, force: true });
});

test('sessionNotes: only Buddy session notes in the date range, newest 3, oldest first, sanitized and capped', () => {
  const root = skeleton(), dir = path.join(root, '02-Shared Work/Handoffs');
  const note = (summary, extra = '') => V.sessionNote({ start: new Date(2026, 10, 3, 9, 0), end: new Date(2026, 10, 3, 9, 30), summary, extraLines: [extra], followUps: ['ship the fix'] });
  fs.writeFileSync(path.join(dir, '2026-11-02 1000 Cursor Buddy - session.md'), note('Monday work'));
  fs.writeFileSync(path.join(dir, '2026-11-03 0900 Cursor Buddy - session.md'), note('Fixed the export', 'password: hunter2'));
  fs.writeFileSync(path.join(dir, '2026-11-03 1400 Cursor Buddy - session.md'), note('Wrote the report'));
  fs.writeFileSync(path.join(dir, '2026-11-03 1400 Cursor Buddy - session (2).md'), note('Second note same minute'));
  fs.writeFileSync(path.join(dir, '2026-11-03 1500 Cursor Buddy - session.md'), note('Third'));
  fs.writeFileSync(path.join(dir, '2026-11-03 1500 Cursor Buddy - agent fix tests.md'), note('agent note'));
  fs.writeFileSync(path.join(dir, '2026-11-03 Claude Code - Cursor Buddy session.md'), note('other agent'));
  const got = V.sessionNotes(root, '2026-11-03', '2026-11-03');
  assert.deepStrictEqual(got.map(n => `${n.date} ${n.time}`), ['2026-11-03 14:00', '2026-11-03 14:00', '2026-11-03 15:00']);
  assert.match(got[0].text, /Done: (Wrote the report|Second note same minute)/);
  assert.match(got[0].text, /ship the fix/);
  assert.doesNotMatch(got[0].text, /type: ai-handoff|Objective|Canonical links|\[\[/);
  const all = V.sessionNotes(root, '2026-11-01', '2026-11-03', { max: 5, maxChars: 900 });
  assert.strictEqual(all.length, 5);
  assert.ok(all.reduce((n, x) => n + x.text.length, 0) <= 900);
  assert.doesNotMatch(all.map(n => n.text).join('\n'), /hunter2/);
  assert.deepStrictEqual(V.sessionNotes(root, '2026-10-01', '2026-10-31'), []);
  assert.deepStrictEqual(V.sessionNotes(path.join(root, 'missing'), '2026-11-03', '2026-11-03'), []);
});
