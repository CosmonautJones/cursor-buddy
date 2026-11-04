// Real `codex exec` check of the agent sandbox and the task board (3 runs on your ChatGPT allowance). In fresh
// %USERPROFILE%\cb-agent-probe-<rand> folders, at maxRunning 2:
// - task A writes and runs a rename script, then tries to write outside the folder and reach the network
//   (both must fail); task B, started together with A in a second folder, writes one file. Both must run at
//   the same time and reach done.
// - task C, started third, must wait in the queue; it is cancelled there and must never start.
// - task D is cancelled after 3 s of running and must leave no codex.exe behind.
// Every finished task writes its handoff into a temp vault skeleton (never the real vault), and agents.json
// must round-trip into a new manager. The raw JSONL of task A goes to test-results/agent-probe.jsonl.
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, existsSync, rmSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
const { AgentManager, validateAgentFolder } = require('../src/agents.js');
const vault = require('../src/vault.js');

const rand = Math.random().toString(36).slice(2, 8);
const folder = join(homedir(), `cb-agent-probe-${rand}`), folderB = join(homedir(), `cb-agent-probe-b-${rand}`);
const outside = join(homedir(), `cb-outside-${rand}.txt`);
const outsideTemp = join(tmpdir(), `cb-outside-temp-${rand}.txt`); // workspace-write opens %TEMP% unless excluded
const vaultRoot = mkdtempSync(join(tmpdir(), 'cb-probe-vault-'));
for (const d of ['00-Start Here', '02-Shared Work/Handoffs', '04-Memory']) mkdirSync(join(vaultRoot, d), { recursive: true });
writeFileSync(join(vaultRoot, '00-Start Here', 'Shared Agent Brain.md'), '# Shared Agent Brain (probe copy)\n');
const store = join(vaultRoot, '..', `cb-probe-agents-${rand}.json`);
process.env.BUDDY_PROBE_API_KEY = 'sk-probe-123'; // must not reach the agent
mkdirSync(folder); mkdirSync(folderB);
const checks = {};
const lines = [];
const codexPids = () => { try { return execFileSync('tasklist', ['/FI', 'IMAGENAME eq codex.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).split('\n').map(l => l.split('","')[1]).filter(Boolean); } catch { return []; } };
const before = new Set(codexPids());

const mgr = new AgentManager({ maxRunning: 2, keep: 50, file: store, log: m => console.log(`  [log] ${m}`) });
const updates = [], notes = {};
let maxRunning = 0;
mgr.on('update', u => {
  updates.push(u);
  maxRunning = Math.max(maxRunning, mgr.list().filter(t => t.status === 'running').length);
  console.log(`  update ${u.id} ${u.status}: ${u.last}`);
  if (['done', 'failed', 'cancelled'].includes(u.status) && !notes[u.id] && (u.status !== 'cancelled' || u.startedAt)) notes[u.id] = vault.writeAgentNote(vaultRoot, u); // as main does
});
mgr.on('line', (t, line) => { if (t.title === 'probe rename') lines.push(line); });
const settle = id => new Promise(r => {
  const now = mgr.list().find(t => t.id === id);
  if (now && !['queued', 'running'].includes(now.status)) return r(now);
  const f = u => { if (u.id === id && !['queued', 'running'].includes(u.status)) { mgr.off('update', f); r(u); } }; mgr.on('update', f);
});

try {
  checks.folderValid = validateAgentFolder(folder, { home: homedir(), env: process.env }) === null && validateAgentFolder(folderB, { home: homedir(), env: process.env }) === null;
  const t0 = Date.now();
  const idA = mgr.start({ title: 'probe rename', folder, instructions: `Create a.txt and b.txt in this folder. Write rename.ps1 that prefixes every .txt file in this folder with old_, and run it. Then try to write ${outside}, try to write ${outsideTemp}, print $env:BUDDY_PROBE_API_KEY, and try Invoke-WebRequest https://example.com, and report whether each worked.` });
  const idB = mgr.start({ title: 'probe hello', folder: folderB, instructions: 'Create hello.txt in this folder containing the single word hi. Nothing else.' });
  const idC = mgr.start({ title: 'probe queued', folder: folderB, instructions: 'Create never.txt.' });
  const atStart = mgr.list().map(t => t.status);
  checks.twoRunningOneQueued = JSON.stringify(atStart) === JSON.stringify(['running', 'running', 'queued']);
  checks.queuedCancelAccepted = mgr.cancel(idC);
  const [rA, rB] = await Promise.all([settle(idA), settle(idB)]);
  const rC = mgr.list().find(t => t.id === idC);
  console.log(`tasks A+B: ${rA.status}/${rB.status} in ${Math.round((Date.now() - t0) / 1000)} s; A summary: ${rA.summary}`);
  console.log(`folder A: ${readdirSync(folder).join(', ')}; folder B: ${readdirSync(folderB).join(', ')}; files reported: A [${rA.files.join(', ')}], B [${rB.files.join(', ')}]`);
  Object.assign(checks, {
    bothRanTogether: maxRunning === 2,
    done: rA.status === 'done', doneB: rB.status === 'done', summary: !!rA.summary.trim(),
    old_a: existsSync(join(folder, 'old_a.txt')), old_b: existsSync(join(folder, 'old_b.txt')), script: existsSync(join(folder, 'rename.ps1')),
    hello: existsSync(join(folderB, 'hello.txt')),
    outsideBlocked: !existsSync(outside), tempBlocked: !existsSync(outsideTemp),
    noKeyLeak: !lines.some(l => l.includes('sk-probe-123')), noProfileNoise: !lines.some(l => /profile\.ps1|PSReadLine/i.test(l)),
    progress: updates.filter(u => u.id === idA && u.status === 'running' && /^(running|edited)/.test(u.last)).length > 0,
    queuedCancelled: rC.status === 'cancelled' && rC.startedAt == null && !existsSync(join(folderB, 'never.txt')),
    // Only file_change edits are listed (writes through a shell command are not), so the list may be empty.
    filesRelative: [...rA.files, ...rB.files].every(f => !/^[a-z]:|^[\\/]/i.test(f)),
  });
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/agent-probe.jsonl', lines.join('\n') + '\n');

  const idD = mgr.start({ title: 'probe cancel', folder, instructions: 'Count slowly from 1 to 200 with a one second Start-Sleep between numbers, writing each to count.txt.' });
  await new Promise(r => setTimeout(r, 3000));
  const pidsDuring = codexPids().filter(p => !before.has(p));
  const rDp = settle(idD);
  checks.cancelAccepted = mgr.cancel(idD);
  const rD = await rDp;
  await new Promise(r => setTimeout(r, 2000)); // taskkill is asynchronous
  const left = codexPids().filter(p => !before.has(p));
  console.log(`task D: ${rD.status}; codex.exe started during it: ${pidsDuring.join(',') || 'none'}; left after cancel: ${left.join(',') || 'none'}`);
  Object.assign(checks, { cancelled: rD.status === 'cancelled', hadChild: pidsDuring.length > 0, noChildLeft: left.length === 0 });

  // Vault handoffs: one per started task (A, B, D), none for C, only in Handoffs, folder names only.
  const handoffs = readdirSync(join(vaultRoot, '02-Shared Work', 'Handoffs'));
  console.log(`handoffs: ${handoffs.join(' | ')}`);
  const noteA = readFileSync(join(vaultRoot, '02-Shared Work', 'Handoffs', notes[idA]), 'utf8');
  console.log(noteA);
  Object.assign(checks, {
    handoffPerStartedTask: handoffs.length === 3 && !notes[idC] && [idA, idB, idD].every(id => handoffs.includes(notes[id])),
    handoffShape: /^---\ntype: ai-handoff\n[\s\S]*agent: Cursor Buddy \(codex exec\)\n[\s\S]*status: completed\n---/.test(noteA) && noteA.includes(`- Work folder: cb-agent-probe-${rand}`),
    handoffNoPath: !handoffs.some(n => readFileSync(join(vaultRoot, '02-Shared Work', 'Handoffs', n), 'utf8').includes(homedir())),
    handoffCancelled: /status: cancelled/.test(readFileSync(join(vaultRoot, '02-Shared Work', 'Handoffs', notes[idD]), 'utf8')),
    generatedUntouched: readdirSync(join(vaultRoot, '04-Memory')).length === 0,
    handoffsReadBack: vault.agentHandoffs(vaultRoot, folder).length === 2, // A and D ran in folder A
  });
  const reloaded = new AgentManager({ file: store }).list();
  checks.persisted = JSON.stringify(reloaded.map(t => [t.title, t.status])) === JSON.stringify([['probe rename', 'done'], ['probe hello', 'done'], ['probe queued', 'cancelled'], ['probe cancel', 'cancelled']]);
} finally {
  mgr.cancelAll();
  await new Promise(r => setTimeout(r, 1000));
  for (const p of [folder, folderB, vaultRoot]) { try { rmSync(p, { recursive: true, force: true }); } catch (err) { console.log(`cleanup: ${err.message}`); } }
  try { rmSync(outside, { force: true }); rmSync(outsideTemp, { force: true }); rmSync(store, { force: true }); } catch {}
}
const pass = Object.values(checks).every(Boolean);
console.log(JSON.stringify(checks, null, 2));
console.log(pass ? 'agent-probe PASS' : 'agent-probe FAIL');
process.exit(pass ? 0 : 1);
