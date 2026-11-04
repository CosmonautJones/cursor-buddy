// Offline check of the vault rules (no Codex, never touches the real vault): builds a temp vault skeleton,
// drives "remember" and a session write through the real src/vault.js functions, and asserts that only the
// Buddy profile and new handoffs were written, a pre-existing note is byte-identical afterwards, nothing
// landed in the generated 04-Memory folder, and a planted sk- line never reached disk. Exit code 1 on failure.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const V = require('../src/vault.js');

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-vault-check-')));
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.relative(root, path.join(dir, e.name)).replaceAll('\\', '/')]);
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
try {
  for (const d of ['00-Start Here', '02-Shared Work/Handoffs', '04-Memory']) fs.mkdirSync(path.join(root, d), { recursive: true });
  const seed = {
    '00-Start Here/Shared Agent Brain.md': '# Shared Agent Brain\nrules\n',
    '00-Start Here/Current Context.md': '---\nowner: coordinator\n---\n# Current Context\n- Groundlink is active\n',
    '02-Shared Work/Handoffs/2026-11-03 Claude Code - other agent.md': '# another agent\'s handoff\n',
    '04-Memory/claude-memory.md': '# generated\n',
  };
  for (const [rel, text] of Object.entries(seed)) fs.writeFileSync(path.join(root, rel), text);
  const before = Object.fromEntries(Object.keys(seed).map(rel => [rel, fs.readFileSync(path.join(root, rel))]));
  const now = new Date();

  check(V.resolveVault(root, {}) === root, 'resolveVault accepts the skeleton');
  check(V.remember(root, V.rememberIntent('remember that my standup is at 9:30'), now).ok, 'remember a fact');
  check(V.remember(root, V.rememberIntent('remember that my key is sk-proj-abcdefghijklmnop123456'), now).why === 'secret', 'a secret fact is refused');
  const block = V.memoryBlock(...Object.values(V.readMemory(root)));
  check(block.includes('my standup is at 9:30') && block.includes('Groundlink'), `memory block has the profile and context (${block.length} chars)`);

  const note = V.sessionNote({ start: new Date(now - 600_000), end: now, model: 'gpt-6-luna', summary: 'Helped with standup notes.\nsk-proj-abcdefghijklmnop123456', decisions: ['token: abc'], followUps: ['Check the agenda'], extraLines: [V.countsLine({ turns: 2, actions: 0, agents: 0, lessons: 0 })] });
  const a = V.writeSession(root, note, now), b = V.writeSession(root, note, now);
  check(a !== b && b.endsWith(' (2).md'), `two sessions in one minute get two notes (${a}, ${b})`);
  for (const rel of ['04-Memory/x.md', '../outside.md', '.obsidian/app.json', path.join(os.tmpdir(), 'x.md')]) {
    let refused = false; try { V.safePath(root, rel); } catch { refused = true; }
    check(refused, `safePath refuses ${rel}`);
  }

  const written = files(root).filter(f => !(f in seed));
  const allowed = f => f === V.PROFILE_NOTE || (f.startsWith(`${V.HANDOFFS}/`) && f.includes('Cursor Buddy - '));
  check(written.length === 3 && written.every(allowed), `only allowed files written: ${written.join(' | ')}`);
  for (const [rel, bytes] of Object.entries(before)) check(fs.readFileSync(path.join(root, rel)).equals(bytes), `unchanged: ${rel}`);
  check(fs.readdirSync(path.join(root, '04-Memory')).length === 1, '04-Memory untouched');
  const all = files(root).map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
  check(!all.includes('sk-proj') && !all.includes('token: abc'), 'planted secrets absent from disk');
  check(/^---\ntype: ai-handoff\n/.test(fs.readFileSync(path.join(root, V.HANDOFFS, a), 'utf8')), 'session note has the handoff frontmatter');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall vault checks passed');
process.exit(failed ? 1 : 0);
