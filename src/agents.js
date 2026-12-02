// Background agents: real work (code edits, commands, folder research, scripts) runs in a background CLI,
// confined to the folder the user picked. Two providers, each through the user's own CLI sign-in, never an API key:
// - codex (default): `codex exec`, sandboxed to the folder, ChatGPT sign-in;
// - claude (optional): Claude Code `claude -p --restricted`, file tools only, confined to the folder, Claude sign-in;
// - local (optional): `codex exec` in the same sandbox, its model calls sent to a model server on this PC.
// buildExecArgs, buildClaudeArgs, agentPrompt, parseEvent, parseClaudeEvent and validateAgentFolder are pure and unit
// tested. The manager talks to backend objects only (BACKENDS below); each task records which one ran it.
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { EventEmitter } = require('node:events');
const { findCodex } = require('./codex');
const { writeJsonAtomic, readJson } = require('./jsonfile');
const { isTestCommand, testCounts } = require('./agent-review');
const { findClaude } = require('./claude');
const { localTarget } = require('./local-model');

// The measured safe flag set (docs/SPEC.md 7.2/7.6). --ignore-user-config is mandatory: with the user's
// own config loaded the agent escaped the sandbox through an MCP tool. The prompt goes on stdin ('-').
// model + effort (both or neither, from brains.pick): -m and the model_reasoning_effort config key; without them
// the plan's default model runs. Never a service tier: agents are background work.
// local: { url, model } runs the same sandbox against a local model server instead of ChatGPT (src/local-model.js):
// a custom Responses API provider with no key, no ChatGPT sign-in and no analytics upload. The url is checked again
// here (localTarget did it at approval), so nothing but this PC or, when allowed, the home network is ever used.
function buildExecArgs({ folder, network = false, model = '', effort = '', local = null }) {
  let provider = ['-c', 'forced_login_method="chatgpt"'];
  if (local) {
    const t = localTarget({ localModelUrl: local.url, localModel: local.model, localModelAllowLan: local.allowLan });
    if (t.error) throw new Error(t.error);
    provider = ['-c', `model_providers.buddy_local={ name = "Local model", base_url = ${JSON.stringify(t.url)}, wire_api = "responses" }`,
      '-c', 'model_provider="buddy_local"', '-c', 'analytics.enabled=false', '-c', 'feedback.enabled=false', '-m', t.model];
  }
  return [
    'exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules',
    '-s', 'workspace-write', '-C', folder,
    ...provider, '-c', 'windows.sandbox="unelevated"',
    '-c', `sandbox_workspace_write.network_access=${network ? 'true' : 'false'}`, '-c', 'approval_policy="never"',
    '-c', 'mcp_servers={}', '-c', 'features.apps=false', '-c', 'features.hooks=false', '-c', 'features.multi_agent=false',
    '-c', 'web_search="disabled"', '-c', 'history.persistence="none"',
    // workspace-write also opens %TEMP% and /tmp by default; keep the agent to the chosen folder only.
    '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true', '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
    '-c', 'allow_login_shell=false', // no login shell: the agent's PowerShell skips the user's profile
    ...(!local && model && effort ? ['-m', model, '-c', `model_reasoning_effort=${JSON.stringify(effort)}`] : []),
    '-',
  ];
}

// The agent's environment is an allowlist: Windows basics plus what codex needs to find its ChatGPT sign-in.
// Everything else (API keys, tokens, OPENAI_BASE_URL...) never reaches the agent or the commands it runs.
const KEEP_ENV = new Set(['systemroot', 'windir', 'systemdrive', 'path', 'pathext', 'temp', 'tmp', 'userprofile', 'appdata', 'localappdata',
  'homedrive', 'homepath', 'comspec', 'codex_home', 'number_of_processors', 'os', 'programdata', 'programfiles', 'programfiles(x86)',
  'programw6432', 'commonprogramfiles', 'commonprogramfiles(x86)', 'commonprogramw6432', 'allusersprofile', 'public', 'username',
  'computername', 'psmodulepath', 'http_proxy', 'https_proxy', 'no_proxy']);
function agentEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (KEEP_ENV.has(k.toLowerCase()) || /^processor_/i.test(k)) out[k] = v;
  return out;
}

// context: what earlier attempts of the same task did (followUpSpec), so a follow-up or rerun picks up from there.
// commands: false for a provider that can only read and edit files (Claude Code here): it says what to run instead.
function agentPrompt(title, instructions, folder, context = '', { commands = true } = {}) {
  return [
    `Task: ${title}`,
    '',
    instructions,
    '',
    ...(context ? ['Earlier attempts of this task (for context; the folder may already hold their changes):', context, ''] : []),
    'Rules:',
    `- Work only inside this folder: ${folder}. Never read, write or delete anything outside it.`,
    commands
      ? '- When the job is batch work, cleanup or automation, write a script file under the folder (for example scripts/<name>.ps1), run it, and keep it.'
      : '- You can read and edit files in the folder but cannot run commands, scripts or tests here. Do the file work, then name in your summary the commands the user should run. Never claim tests pass.',
    '- If something is blocked or fails, say so plainly instead of working around the sandbox.',
    '- If a permission, the sandbox or something outside the folder stopped you, start your final message with "BLOCKED:" and the reason.',
    '- If you need a decision or information only the user can give, start your final message with "NEEDS YOU:" and the question.',
    '- Finish with one or two plain sentences summarising what changed. They are read aloud, so no markdown, lists or code.',
  ].join('\n');
}

const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// One JSONL line of `codex exec --json` (0.162) -> { kind, text?, usage? } or null.
// kinds: progress (a status line), message (agent text, kept as the summary), command (a finished command and its
// exit code, kept as evidence), error, done, failed.
function parseEvent(line) {
  let ev; try { ev = JSON.parse(line); } catch { return null; }
  if (!ev || typeof ev !== 'object') return null;
  const item = ev.item || {};
  const errorText = ev.type === 'error' ? ev.message : item.type === 'error' ? item.message : null;
  // Not errors: codex's notice about ignored config, and its warning that a local model has no metadata it knows.
  if (errorText != null) return /^Codex is ignoring|^Model metadata for .* not found/.test(errorText) ? null : { kind: 'error', text: clip(errorText, 200) };
  switch (ev.type) {
    case 'thread.started': return { kind: 'progress', text: 'started' };
    case 'turn.completed': return { kind: 'done', usage: ev.usage || null };
    case 'turn.failed': return { kind: 'failed', text: clip(ev.error?.message || 'turn failed', 200) };
    case 'item.started':
      return item.type === 'command_execution' ? { kind: 'progress', text: `running ${clip(unwrapShell(item.command), 60)}` } : null;
    case 'item.completed':
      if (item.type === 'file_change') { const n = (item.changes || []).length; return { kind: 'progress', text: `edited ${n} file${n === 1 ? '' : 's'}`, files: (item.changes || []).map(c => c.path).filter(Boolean) }; }
      if (item.type === 'agent_message' && item.text) return { kind: 'message', text: item.text.trim() };
      // A finished command is evidence for Buddy's review (src/agent-review.js), not a progress line.
      // A test run also keeps its counts (never its raw output), so "0 tests" or "2 failing" can't pass as green.
      if (item.type === 'command_execution') {
        const command = unwrapShell(item.command), exit = typeof item.exit_code === 'number' ? item.exit_code : null;
        const tests = isTestCommand(command) ? testCounts(String(item.aggregated_output || '').slice(-8000)) : null;
        return { kind: 'command', command: clip(command, 200), exit, ...(tests ? { tests } : {}) };
      }
      return null;
    default: return null;
  }
}

// Codex wraps commands as `"C:\...\powershell.exe" -Command 'real command'`; show just the real one.
function unwrapShell(cmd) {
  const m = /^(?:"[^"]*?|\S*?)(?:powershell|pwsh|cmd)(?:\.exe)?"?\s+(?:-NoProfile\s+)?(?:-Command|\/c)\s+['"]?([\s\S]*?)['"]?$/i.exec(String(cmd || ''));
  return m ? m[1] : String(cmd || '');
}

// The Codex CLI backend: everything the manager needs to run one task. Another backend is an object with the
// same shape: id, label, exe(), args(task), env(env), prompt(task), parseEvent(line) (one event, a list, or null),
// and what it can do: network (it honours the network setting) and commands (it can run commands and tests).
const codexBackend = {
  id: 'codex',
  label: 'ChatGPT',
  network: true,
  commands: true,
  exe: () => findCodex(),
  args: task => buildExecArgs({ folder: task.workdir || task.folder, network: task.network, model: task.model, effort: task.effort }),
  env: agentEnv,
  prompt: task => agentPrompt(task.title, task.instructions, task.workdir || task.folder, task.context),
  parseEvent,
};

// ---- Claude Code (optional second provider) ----
// Measured with Claude Code 2.1.333 on 2026-12-01 (Linux; re-measure on Windows): with these flags a Write outside
// the working folder was refused ("--restricted confines the file tools to the working directory"), Bash did not
// exist, and a Write inside the folder worked. Claude Code has no OS sandbox for commands on Windows, so this
// provider gets no command or web tools at all: that is what keeps it inside the folder and off the network.
//   --restricted: no command tools, ignores the user's/project's settings files and hooks, confines file tools;
//   --tools / --allowedTools: exactly the file tools; --permission-mode dontAsk: anything else is denied, not asked;
//   --strict-mcp-config with no --mcp-config: no MCP servers; --disable-slash-commands: no skills;
//   --no-session-persistence: no transcript kept. The prompt goes on stdin. --model only when a tier picks one.
const CLAUDE_TOOLS = 'Read,Edit,Write,Glob,Grep';
function buildClaudeArgs({ model = '' } = {}) {
  return [
    '-p', '--output-format', 'stream-json', '--verbose',
    '--restricted', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands',
    '--permission-mode', 'dontAsk',
    '--tools', CLAUDE_TOOLS, '--allowedTools', CLAUDE_TOOLS,
    '--disallowedTools', 'Bash,PowerShell,WebFetch,WebSearch,Task',
    ...(model ? ['--model', model] : []),
  ];
}

// The tier's Claude model: an alias that tracks the newest of its family ('' = the user's plan default).
const CLAUDE_TIER_MODEL = { quick: 'haiku', standard: '', deep: 'opus' };
const claudeModel = tier => CLAUDE_TIER_MODEL[tier] ?? '';

// The same allowlist as Codex's, with Claude Code's own config folder instead of Codex's. ANTHROPIC_API_KEY,
// ANTHROPIC_AUTH_TOKEN, ANTHROPIC_BASE_URL, CLAUDE_CODE_OAUTH_TOKEN and every other variable never reach it,
// so it signs in only the way the user signed in with `claude` itself. Non-essential traffic (telemetry,
// auto-update) is switched off for agent runs.
const CLAUDE_KEEP_ENV = new Set([...KEEP_ENV].filter(k => k !== 'codex_home').concat(['claude_config_dir', 'claude_code_git_bash_path', 'home']));
function claudeEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (CLAUDE_KEEP_ENV.has(k.toLowerCase()) || /^processor_/i.test(k)) out[k] = v;
  out.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  return out;
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// One line of `claude -p --output-format stream-json --verbose` -> the same events as parseEvent (a list when one
// line holds several), or null. Text is kept as the summary (the final `result` wins), edits list their files,
// refused or failed tools show as errors, and the result ends the run as done or failed.
function parseClaudeEvent(line) {
  let ev; try { ev = JSON.parse(line); } catch { return null; }
  if (!ev || typeof ev !== 'object') return null;
  if (ev.type === 'system' && ev.subtype === 'init') return { kind: 'progress', text: 'started' };
  const content = Array.isArray(ev.message?.content) ? ev.message.content : [];
  if (ev.type === 'assistant') {
    const out = [];
    for (const c of content) {
      if (c?.type === 'text' && c.text?.trim()) out.push({ kind: 'message', text: c.text.trim() });
      else if (c?.type === 'tool_use' && EDIT_TOOLS.has(c.name)) {
        const f = c.input?.file_path || c.input?.notebook_path;
        out.push({ kind: 'progress', text: `editing ${clip(f ? path.win32.basename(String(f).replace(/\//g, '\\')) : 'a file', 60)}` });
      } else if (c?.type === 'tool_use' && c.name) out.push({ kind: 'progress', text: `${String(c.name).toLowerCase()} ${clip(c.input?.pattern || c.input?.file_path || c.input?.path || '', 50)}`.trim() });
    }
    return out.length ? out : null;
  }
  if (ev.type === 'user') {
    const out = [];
    for (const c of content) {
      if (c?.type !== 'tool_result') continue;
      const text = typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map(x => x?.text || '').join(' ') : '';
      if (c.is_error) out.push({ kind: 'error', text: clip(text.replace(/<\/?tool_use_error>/g, ''), 200) || 'a tool failed' });
    }
    return out.length ? out : null;
  }
  if (ev.type === 'result') {
    // Files: only writes the CLI let through. Denied ones are listed in permission_denials, so they are left out.
    const denied = Array.isArray(ev.permission_denials) ? ev.permission_denials : [];
    const out = denied.map(d => ({ kind: 'error', text: clip(`not allowed: ${d?.tool_name || 'a tool'}${d?.tool_input?.file_path ? ` ${d.tool_input.file_path}` : d?.tool_input?.command ? ` ${d.tool_input.command}` : ''}`, 200) }));
    if (ev.subtype === 'success' && !ev.is_error) {
      if (typeof ev.result === 'string' && ev.result.trim()) out.push({ kind: 'message', text: ev.result.trim() });
      out.push({ kind: 'done', usage: ev.usage || null });
    } else out.push({ kind: 'failed', text: clip((typeof ev.result === 'string' && ev.result) || (Array.isArray(ev.errors) && ev.errors.join(' ')) || ev.subtype || 'the run failed', 200) });
    return out;
  }
  return null;
}

// Edited files come from the CLI's own record of successful edits: a tool_result for an Edit/Write tool_use that was
// not an error. parseClaudeEvent is per line, so the backend keeps which tool_use ids were edits until their result.
function claudeEdits() {
  const pending = new Map();
  return line => {
    const events = [].concat(parseClaudeEvent(line) || []);
    let ev; try { ev = JSON.parse(line); } catch { return events; }
    for (const c of Array.isArray(ev?.message?.content) ? ev.message.content : []) {
      if (ev.type === 'assistant' && c?.type === 'tool_use' && EDIT_TOOLS.has(c.name) && (c.input?.file_path || c.input?.notebook_path)) pending.set(c.id, c.input.file_path || c.input.notebook_path);
      if (ev.type === 'user' && c?.type === 'tool_result' && pending.has(c.tool_use_id)) {
        const f = pending.get(c.tool_use_id); pending.delete(c.tool_use_id);
        if (!c.is_error) events.push({ kind: 'progress', text: 'edited 1 file', files: [f] });
      }
    }
    return events.length ? events : null;
  };
}

const claudeBackend = {
  id: 'claude',
  label: 'Claude Code',
  network: false, // no web or command tools: the network setting can't widen it
  commands: false,
  exe: () => findClaude(),
  args: task => buildClaudeArgs({ model: task.model }),
  env: claudeEnv,
  prompt: task => agentPrompt(task.title, task.instructions, task.workdir || task.folder, task.context, { commands: false }),
  parseEvent: parseClaudeEvent,
  // A parser with memory for one run (edited files arrive as a tool_use, then its result).
  parser: claudeEdits,
};

// ---- Local open model (optional third provider) ----
// Codex CLI itself, with the same sandbox, flags, prompt and JSONL events as ChatGPT, so commands, tests, the
// network setting and Buddy's evidence review all work the same; only the model calls go to a server on this PC
// (Ollama, LM Studio, or anything with an OpenAI Responses endpoint). Measured with Codex CLI 0.172 on Linux on
// 2026-12-01 against a stub server: the run, a command's exit code, and a refused write outside the folder.
// The task carries the url and model it was approved with (task.endpoint, task.model).
// The model server is reached directly: localhost and 127.0.0.1 are added to NO_PROXY, so a proxy set for the
// agent's commands never sees the task text.
function localEnv(env) {
  const out = agentEnv(env);
  const key = Object.keys(out).find(k => k.toLowerCase() === 'no_proxy');
  const have = key ? String(out[key]) : '';
  if (key && key !== 'NO_PROXY') delete out[key];
  out.NO_PROXY = [have, 'localhost', '127.0.0.1', '::1'].filter(Boolean).join(',');
  return out;
}
const localBackend = {
  id: 'local',
  label: 'Local model',
  network: true, // the sandbox honours the network setting for the agent's commands, as with ChatGPT
  commands: true,
  exe: () => findCodex(),
  args: task => buildExecArgs({ folder: task.workdir || task.folder, network: task.network, local: { url: task.endpoint, model: task.model, allowLan: task.endpointLan } }),
  env: localEnv,
  prompt: task => agentPrompt(task.title, task.instructions, task.workdir || task.folder, task.context),
  parseEvent,
};

// The providers a task may run on, by id. ChatGPT (codex) is the default everywhere.
const BACKENDS = { codex: codexBackend, claude: claudeBackend, local: localBackend };
const PROVIDERS = Object.keys(BACKENDS);
const providerLabel = id => BACKENDS[id]?.label || String(id || '');

// A changed path as a name relative to the task's folder (absolute paths inside it, or already relative).
function relName(folder, p) {
  const w = path.win32, s = String(p || '');
  if (!w.isAbsolute(s)) return s.replace(/^\.[\\/]/, '');
  const rel = w.relative(folder, s);
  return rel && !rel.startsWith('..') && !w.isAbsolute(rel) ? rel : w.basename(s);
}

// "review the last agent's diff", "review the agent's changes", "what did the agent change?"
function reviewIntent(text) {
  const t = String(text || '').toLowerCase().replace(/\u2019/g, "'");
  return /\breview\b.*\bagents?'?s?\b.*\b(diff|changes?|work|edits?)\b/.test(t) || /\bwhat did (the|that|my) (last )?agent (change|do|edit)\b/.test(t)
    || /\breview (the|that) (last )?(diff|changes)\b/.test(t);
}

// What a finished agent changed, for a MODE: review turn: a read-only git diff when the folder is a git repo,
// else null. run(args) runs git and resolves its stdout. --no-optional-locks: not even an index refresh.
const REVIEW_MAX = 8000;
async function gitDiff(folder, run) {
  const git = args => run(['--no-optional-locks', '-C', folder, ...args]);
  try { if ((await git(['rev-parse', '--is-inside-work-tree'])).trim() !== 'true') return null; } catch { return null; }
  const [stat, untracked, diff] = await Promise.all([git(['diff', '--stat']), git(['ls-files', '--others', '--exclude-standard']), git(['diff'])].map(p => p.catch(() => '')));
  return [stat.trim() && `git diff --stat:\n${stat.trim()}`, untracked.trim() && `New files not yet in git:\n${untracked.trim()}`, diff.trim() && `git diff:\n${diff.trim()}`]
    .filter(Boolean).join('\n\n') || 'git shows no changes';
}

// The user text of a MODE: review turn for task t: what it was asked to do (the goal the review judges it by),
// its summary, Buddy's own evidence check (src/agent-review.js), the commands it ran with their exit codes, and the
// diff (or its changed files), at most REVIEW_MAX characters of change detail.
function reviewText(t, diff) {
  const files = (t.files || []).length ? t.files.join('\n') : 'none reported';
  let body = diff == null ? `The folder is not a git repository. Files the agent changed:\n${files}` : diff;
  if (body.length > REVIEW_MAX) body = `${body.slice(0, REVIEW_MAX)}\n… (truncated at ${REVIEW_MAX / 1000} KB: review what is shown)`;
  const goal = String(t.instructions || '').trim();
  const gaps = t.review?.gaps?.length ? t.review.gaps.map(g => `- ${g}`).join('\n') : '';
  const cmds = (t.commands || []).slice(-8).map(c => `- ${clip(c.command, 120)} -> ${c.exit == null ? 'exit unknown' : `exit ${c.exit}`}${c.tests ? ` (${c.tests.total} tests, ${c.tests.failed} failed)` : ''}`).join('\n');
  return [`Review what the background agent changed for the task "${t.title}" (${t.status}).`,
    ...(goal ? [`What it was asked to do: ${clip(goal, 1500)}`] : []),
    `Its summary: ${t.summary || 'none'}`,
    ...(gaps ? [`Buddy's evidence check found:\n${gaps}`] : t.review ? ["Buddy's evidence check found no gaps."] : []),
    ...(cmds ? [`Commands it ran (newest last):\n${cmds}`] : []),
    '', body].join('\n');
}

// Refuses folders an agent must never get write access to. Returns null when fine, else a short reason.
// The rules run on the path and on its real target, so a junction or symlink can't point past them.
// protect lists folders holding Buddy's own state, the vault and Codex's home: an agent folder may be neither
// inside nor around any of them. isDir and realpath are injectable so the checks stay testable without the disk.
function validateAgentFolder(p, { home = '', env = {}, protect = [], isDir = d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } },
  realpath = d => { try { return fs.realpathSync.native(d); } catch { return d; } } } = {}) {
  if (!p || typeof p !== 'string' || !p.trim()) return 'no folder chosen';
  if (!path.win32.isAbsolute(p) || !/^([a-z]:|\\\\)/i.test(p)) return 'not a full path';
  const why = folderRule(p, home, env, protect);
  if (why) return why;
  if (!isDir(p)) return 'that folder does not exist';
  const real = realpath(p);
  if (real && real !== p) { const r = folderRule(real.replace(/^\\\\\?\\/, ''), home, env, protect); if (r) return `that folder links to ${real}: ${r}`; }
  return null;
}

// A task may start only in a folder the user still allows (settings.agentFolders) and that still passes
// validateAgentFolder. Checked at every start, so a retry or an offer still waiting for approval never outlives the user
// removing its folder (a task already approved and queued for a free slot is not rechecked), and a hand-edited settings.json can't add a blocked one. Null when fine, else a short reason.
function allowedAgentFolder(p, allowed = [], opts = {}) {
  const key = d => path.win32.resolve(String(d)).replace(/[\\/]+$/, '').toLowerCase();
  if (p && typeof p === 'string' && p.trim() && !allowed.some(a => typeof a === 'string' && a.trim() && key(a) === key(p))) return 'not one of your agent folders';
  return validateAgentFolder(p, opts);
}

function folderRule(p, home, env, protect = []) {
  const w = path.win32;
  if (!w.isAbsolute(p) || !/^([a-z]:|\\\\)/i.test(p)) return 'not a full path';
  const norm = d => w.resolve(d).replace(/[\\/]+$/, '').toLowerCase();
  const target = norm(p);
  const inside = base => base && (target === norm(base) || target.startsWith(norm(base) + '\\'));
  if (norm(w.parse(w.resolve(p)).root) === target) return 'a whole drive is too broad';
  if (home && norm(home) === target) return 'your whole user folder is too broad';
  if (home && norm(home).startsWith(target + '\\')) return 'that folder contains your whole user folder';
  if (inside(env.WINDIR || env.windir || env.SystemRoot)) return 'Windows system folders are off limits';
  for (const k of ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432']) if (inside(env[k])) return 'Program Files is off limits';
  for (const d of protect) if (d && (inside(d) || norm(d).startsWith(target + '\\'))) return `that folder holds or is inside ${d}, which agents must not change`;
  return null;
}

// Voice commands about agents. "merge it" / "discard it" (or "undo it": for a task that ran in place, discard
// undoes and merge keeps) count only while a finished task's result card is recent (`recent`), so "merge these cells" in a spreadsheet never reaches git; naming the agent always counts.
// -> 'merge' | 'discard' | 'followup' | 'status' | null
function agentIntent(text, { recent = false } = {}) {
  const t = String(text || '').toLowerCase().replace(/’/g, "'").replace(/[.!?,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(please )?(go ahead and )?(merge|apply|accept) (it|that|them|those|those changes|the changes)( in)?( please)?$/.test(t)) return recent ? 'merge' : null;
  if (/^(please )?(discard|drop|throw away|scrap|undo|revert) (it|that|them|those|those changes|the changes)( away)?( please)?$/.test(t) || /^throw (it|that) away$/.test(t)) return recent ? 'discard' : null;
  if (/^(ok |okay |yes |yeah )?(please )?(go ahead and )?(follow up|follow it up|send it back|have it fix (it|that|those)|fix the gaps)( on (it|that))?( please)?$/.test(t)) return recent ? 'followup' : null;
  if (/\b(merge|apply|accept)\b/.test(t) && /\bagent/.test(t)) return 'merge';
  if (/\b(follow up|send (it|the task) back)\b/.test(t) && /\bagent/.test(t)) return 'followup';
  if (/\b(discard|drop|throw away|scrap)\b/.test(t) && /\bagent/.test(t)) return 'discard';
  if (/\bhow('s| is| are)( the| my| that)? (agents?|tasks?|background (task|job)s?)( (is |are )?(going|doing|coming along))?\b/.test(t)
    || /\bwhat (is|are|'s) (the |my )?agents? (doing|up to|working on)\b/.test(t) || /\b(agent|task) (status|progress)\b/.test(t)
    || /\bis (the|my|that) (agent|task) (done|finished|ready)( yet)?\b/.test(t)) return 'status';
  return null;
}

// A spoken check-in on the board, built locally (no model turn): what runs, for how long, and its last line.
function statusSpeech(list, now = Date.now()) {
  const mins = t => Math.max(1, Math.round((now - (t.startedAt || now)) / 60_000));
  const running = list.filter(t => t.status === 'running'), queued = list.filter(t => t.status === 'queued');
  const open = t => (t.worktree || t.snapshot?.dir) && !t.resolved; // a worktree or an undo copy waiting for a decision
  const waiting = list.filter(t => ['done', 'failed', ...WAITING].includes(t.status) && open(t));
  const stuck = list.filter(t => WAITING.includes(t.status) && !open(t) && !list.some(x => x.parentId === t.id));
  const out = running.slice(0, 2).map(t => `${t.title}: ${mins(t)} minute${mins(t) === 1 ? '' : 's'} in${t.last && t.last !== 'starting' ? `, ${clip(t.last, 60)}` : ''}.`);
  if (running.length > 2) out.push(`And ${running.length - 2} more running.`);
  if (queued.length) out.push(`${queued.length} queued.`);
  for (const t of stuck.slice(-2)) out.push(`${t.title} ${t.status === 'blocked' ? 'is blocked' : 'needs you'}: ${clip(t.blocker || t.last, 100)}`);
  if (stuck.length > 2) out.push(`And ${stuck.length - 2} more waiting on you.`);
  if (stuck.length) out.push('Follow up from the Tasks tab when you are ready.');
  const w = waiting[waiting.length - 1];
  if (w) out.push(`${w.title} is ${w.status === 'done' ? 'done' : 'stopped'} and waiting for you: ${w.worktree ? 'say merge it or discard it' : 'say undo it, or keep it from the Tasks tab'}.`);
  return out.join(' ') || 'No agents are running.';
}

// Sentences for speech: the first n of a summary.
function firstSentences(text, n = 2) {
  return String(text || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/).slice(0, n).join(' ');
}

// Task statuses. queued and running are live; the rest are ended. blocked: the agent said a permission, the sandbox
// or something outside its folder stopped it; needs-you: it needs a decision or information from the user. Both
// wait for a follow-up (followUpSpec), which is offered and approved like a new task.
const LIVE = ['queued', 'running'];
const ENDED = ['done', 'failed', 'blocked', 'needs-you', 'cancelled'];
const WAITING = ['blocked', 'needs-you'];

// The agent's final message -> { status: 'blocked' | 'needs-you', reason } when it opens with the marker the prompt
// asks for (agentPrompt), else null. Only the opening counts, so a summary that merely mentions the word doesn't.
function endMarker(summary) {
  const m = /^\s*(?:\*\*)?(BLOCKED|NEEDS[ _-]?(?:YOU|INPUT))(?:\*\*)?\s*[:\-–—]\s*([\s\S]*)$/i.exec(String(summary || ''));
  if (!m) return null;
  return { status: /^blocked$/i.test(m[1]) ? 'blocked' : 'needs-you', reason: clip(m[2], 300) || (/^blocked$/i.test(m[1]) ? 'blocked' : 'needs your input') };
}

// What the next attempt of a task should know: each earlier attempt's outcome, its blocker or summary, and the
// files it changed. chain: the attempts oldest first (AgentManager.chain); the newest few are kept, clipped.
function attemptContext(chain, max = 3) {
  return chain.slice(-max).map(t => {
    const head = `Attempt ${t.attempt || 1}${t.note ? ` (follow-up: ${clip(t.note, 200)})` : ''}: ${t.status}.`;
    const what = t.blocker ? `Stopped because: ${clip(t.blocker, 300)}` : clip(t.summary || t.last, 400);
    const files = (t.files || []).length ? `Files changed: ${t.files.slice(0, 15).join(', ')}` : '';
    return [head, what, files].filter(Boolean).join(' ');
  }).join('\n');
}

// A follow-up or rerun of an ended task -> the 'task' action to offer (through the access level, like any TASK),
// or { error }. Permissions are checked again now and never inherited broader:
//   - the folder must still be Buddy's agent folder (current.folder) and still pass validateAgentFolder
//     (current.folderProblem); a task from a folder the user has since moved away from is refused;
//   - network is on only when the earlier attempt had it AND it is still allowed (current.network). A follow-up
//     that asks for network the earlier attempt did not have (opts.network) needs it allowed in Settings, and is
//     marked risky so every access level asks before it starts;
//   - a task whose worktree still waits for merge or discard is continued there: the new attempt runs in the same
//     worktree and branch, so it builds on the unmerged work without the user merging or discarding it first, and
//     never touches their checkout. (Once it starts, the earlier attempt is resolved 'continued' and the decision
//     moves to the new one.) A task already continued is refused: follow up on its newer attempt.
//   - the provider stays the earlier attempt's unless the user picks another (opts.provider, one of PROVIDERS); a
//     provider without network (Claude Code) never gets it, whatever was asked.
// note: the user's added scope, the answer to a NEEDS YOU, or how they resolved a blocker. Empty = a plain rerun.
// review: Buddy's own list of what the earlier attempt left missing (src/agent-review.js reviewNote), sent along.
// noUndo: run in place without an undo copy (only after a task was blocked because its folder is too big to copy);
// always asked, at every access level, and never passed on to a later attempt.
function followUpSpec(parent, chain, { note = '', network = false, review = '', noUndo = false, provider = '' } = {}, current = {}) {
  if (!parent) return { error: 'no such task' };
  if (!ENDED.includes(parent.status)) return { error: 'that task is still running' };
  if (!parent.instructions) return { error: 'nothing to retry' };
  if (parent.resolved === 'continued') return { error: 'a newer attempt carries its changes: follow up on that one' };
  const carry = parent.worktree && !parent.resolved ? { worktree: parent.worktree } : {};
  const norm = f => path.win32.resolve(String(f || '')).replace(/[\\/]+$/, '').toLowerCase();
  if (!current.folder || norm(current.folder) !== norm(parent.folder)) return { error: "Buddy's agent folder changed since this task ran: choose that folder again to follow up" };
  const why = current.folderProblem ? current.folderProblem(parent.folder) : null;
  if (why) return { error: `agent folder: ${why}` };
  if (provider && !BACKENDS[provider]) return { error: 'unknown provider' };
  const backend = provider || (BACKENDS[parent.backend] ? parent.backend : 'codex'), canNet = BACKENDS[backend].network !== false;
  const widen = canNet && !!network && !parent.network;
  if (widen && !current.network) return { error: 'network access is off in Settings' };
  note = clip(note, 2000);
  review = String(review || '').trim().slice(0, 3000);
  const instructions = [parent.instructions, note ? `Follow-up from the user: ${note}` : '', review].filter(Boolean).join('\n\n');
  return {
    kind: 'task', title: parent.title, instructions, context: attemptContext(chain), folder: parent.folder,
    network: canNet && (!!parent.network || widen) && !!current.network, tier: parent.tier, provider: backend,
    // A new provider can't run the old one's model name: the tier picks again (main.js mapAction).
    // A local task always takes today's local model and address from Settings (checked again), never the old ones.
    ...(backend === (parent.backend || 'codex') && backend !== 'local' ? { model: parent.model, effort: parent.effort } : { model: '', effort: '', repick: true }),
    parentId: parent.id, origin: note || review ? 'followup' : 'rerun', note: note || (review ? "fix the gaps in Buddy's review" : ''),
    ...carry,
    ...(widen ? { risky: true, why: 'asks for network access the earlier attempt did not have' } : {}),
    ...(noUndo ? { noUndo: true, risky: true, why: [widen && 'asks for network access the earlier attempt did not have', "runs without an undo copy, so its changes can't be undone"].filter(Boolean).join(' and ') } : {}),
  };
}

// worktree: { repo, worktree, workdir, branch, base } when the task runs in its own git worktree (src/worktree.js);
// resolved: 'merged' | 'discarded' once the user decided (or 'empty' when it changed nothing, or 'continued' when a
// follow-up took over its worktree).
// Linked history: parentId (the attempt it follows), rootId (the first attempt), attempt (1, 2, ...), origin
// ('new' | 'rerun' | 'followup'), note (the follow-up's added scope) and blocker (the BLOCKED / NEEDS YOU reason).
// review: Buddy's own check of the result against the task (src/agent-review.js), set once it ended.
// followUpOf: the id of the task this one follows up (same as parentId for a follow-up or rerun).
// commands: [{command, exit}] the run finished, as evidence.
// endpoint / endpointLan: a local-model task's server address and whether a home-network one was allowed then.
// snapshot: a task without a worktree runs in the folder itself, one at a time per folder, after Buddy copied it
// (src/snapshot.js): { dir, files, bytes } or { skipped: why } (then it is blocked unless noUndo). Its resolved is
// 'undone' | 'kept' (or 'empty' when it changed nothing) once the user decided.
const PUBLIC = ['id', 'title', 'folder', 'status', 'startedAt', 'endedAt', 'last', 'summary', 'filesChanged', 'files', 'backend', 'tier', 'model', 'worktree', 'resolved',
  'parentId', 'rootId', 'attempt', 'origin', 'note', 'blocker', 'network', 'review', 'followUpOf', 'snapshot', 'noUndo', 'endpoint'];
const SAVED = [...PUBLIC, 'instructions', 'effort', 'context', 'commands', 'endpointLan'];

// Folders compare as Windows paths: case-insensitive, no trailing slash. Two overlap when equal or one holds the other.
const folderKey = d => path.win32.resolve(String(d || '')).replace(/[\\/]+$/, '').toLowerCase();
function overlaps(a, b) {
  const x = folderKey(a), y = folderKey(b);
  return x === y || x.startsWith(`${y}\\`) || y.startsWith(`${x}\\`);
}
const WAIT_FOLDER = 'waiting: another task is changing this folder';
const MAX_COMMANDS = 30;
const MAX_FILES = 50;

// Runs at most maxRunning agents at once and queues the rest. Emits 'update' with a task's public view
// on every change and 'line' (task, raw stdout line) for logging. Keeps the last `keep` tasks; with `file`
// they persist there (a task still queued or running when Buddy closed is loaded as cancelled).
// Everything about the CLI comes from the task's backend: `backend` is the default one, `backends` every one a task
// may name (BACKENDS plus the default). `exe(backend)` overrides backend.exe() (tests).
// canRun(task) -> null | why: asked before every task starts and by recheck(), so a task never runs (or keeps
// running) in a folder the user no longer allows. undo: { take(task) -> Promise<snapshot>, settle(task), drop(snapshot) }
// (main wires src/snapshot.js): a task without a worktree is copied before it starts and recorded when it ends.
// Tasks without a worktree never run at the same time in overlapping folders, and never while the folder is
// locked (lock(): an undo or merge in progress); worktree tasks run in parallel as before.
class AgentManager extends EventEmitter {
  constructor({ backend = codexBackend, backends = BACKENDS, maxRunning = 2, timeoutMs = 15 * 60_000, keep = 20, file = null, log = () => {}, exe = b => b.exe(), spawnFn = spawn, kill = killTree, canRun = () => null, undo = null } = {}) {
    super();
    Object.assign(this, { backend, backends: { ...backends, [backend.id]: backend }, maxRunning, timeoutMs, keep, file, log, exe, spawnFn, kill, canRun, undo });
    this.locks = [];
    this.tasks = file ? loadTasks(file, log) : []; this.seq = 0;
    for (const t of this.tasks) this.seq = Math.max(this.seq, Number(String(t.id).slice(1)) || 0);
    if (this.tasks.length) this._save();
  }

  list() { return this.tasks.map(view); }
  // A task with its instructions (for Retry), or null.
  get(id) { const t = this.tasks.find(x => x.id === id); return t ? { ...view(t), instructions: t.instructions, effort: t.effort, commands: (t.commands || []).map(c => ({ ...c })) } : null; }
  // Every kept attempt of the task id belongs to, oldest first (attempts trimmed by `keep` are gone).
  chain(id) {
    const t = this.tasks.find(x => x.id === id);
    if (!t) return [];
    return this.tasks.filter(x => x.rootId === t.rootId).sort((a, b) => a.attempt - b.attempt).map(view);
  }

  setMaxRunning(n) { this.maxRunning = n; this._pump(); }

  // folder must already be validated. tier/model/effort: frozen when it was approved (model '' = the plan default).
  // Returns the task id.
  // nextId(): the id start() will give, so the caller can make the task's worktree first.
  nextId() { return `a${this.seq + 1}`; }
  // parentId/origin/note/context: a follow-up or rerun (followUpSpec); it joins the parent's history chain.
  // backend: the provider id ('' = the default). A provider without network (backend.network false) never gets it.
  start({ title, instructions, folder, network = false, tier = 'standard', model = '', effort = '', worktree = null, parentId = '', origin = '', note = '', context = '', followUpOf = '', backend = '', noUndo = false, endpoint = '', endpointLan = false }) {
    const b = backend ? this.backends[backend] : this.backend;
    if (!b) throw new Error(`unknown agent provider: ${backend}`);
    network = !!network && b.network !== false;
    const parent = parentId ? this.tasks.find(x => x.id === parentId) : null;
    const id = `a${++this.seq}`;
    const t = { id, title: clip(title, 80) || 'task', instructions, folder, worktree, workdir: worktree?.workdir || '', resolved: '', review: null, followUpOf: followUpOf || parentId || '', commands: [], endpoint: b.id === 'local' ? String(endpoint || '') : '', endpointLan: b.id === 'local' && !!endpointLan, network: !!network, tier, model: model || '', effort: effort || '', backend: b.id, status: 'queued', startedAt: null, endedAt: null, last: 'queued', summary: '', child: null, timer: null, completed: false, fileSet: new Set(), files: [], filesChanged: 0,
      parentId: parentId || '', rootId: parent ? parent.rootId : parentId || id, attempt: parent ? parent.attempt + 1 : parentId ? 2 : 1, origin: parentId ? origin || 'rerun' : 'new', note: note || '', blocker: '', context: context || '', snapshot: null, noUndo: !!noUndo };
    this.tasks.push(t);
    const done = this.tasks.filter(x => !LIVE.includes(x.status));
    while (this.tasks.length > this.keep && done.length) this.tasks.splice(this.tasks.indexOf(done.shift()), 1);
    this.log(`agent ${t.id} queued on ${b.id}: ${t.title}${parentId ? ` (${t.origin} of ${parentId}, attempt ${t.attempt})` : ''} in ${folder}${worktree ? ` (worktree ${worktree.branch})` : ''}${network ? ' (network on)' : ''} [${tier}${model ? ` ${model} ${effort}` : ', plan default model'}]`);
    this._emit(t);
    this._save();
    this._pump();
    return t.id;
  }

  // The user merged or discarded a task's worktree (or it changed nothing): the board stops offering both.
  resolve(id, how) {
    const t = this.tasks.find(x => x.id === id);
    if (!t) return;
    t.resolved = how;
    this._emit(t);
    this._save();
  }

  // Buddy reviewed a finished task (main runs reviewTask once git has counted the worktree's changes).
  setReview(id, review) {
    const t = this.tasks.find(x => x.id === id);
    if (!t) return;
    t.review = review;
    this._emit(t);
    this._save();
  }

  cancel(id, why = 'cancelled') {
    const t = this.tasks.find(x => x.id === id);
    if (!t || !LIVE.includes(t.status)) return false;
    this._finish(t, 'cancelled', why);
    return true;
  }

  // Asks canRun again for every queued and running task (the user removed a folder, or what is protected changed):
  // each one no longer allowed is cancelled, a running one stopped. Returns the cancelled tasks.
  recheck() {
    const out = [];
    // Queued first: stopping a running one frees a slot, and nothing that is about to be stopped may take it.
    for (const t of [...this.tasks.filter(x => x.status === 'queued'), ...this.tasks.filter(x => x.status === 'running')]) {
      const why = this.canRun(view(t));
      if (why && this.cancel(t.id, `stopped: ${why}`)) out.push(view(t));
    }
    return out;
  }

  // True while a task without a worktree runs (or an undo or merge holds a lock) in a folder overlapping `folder`.
  busy(folder) {
    return this.tasks.some(t => t.status === 'running' && !t.worktree && overlaps(t.folder, folder)) || this.locks.some(l => overlaps(l, folder));
  }

  // Holds `folder` (no task without a worktree starts in it) until the returned release() is called.
  lock(folder) {
    const entry = String(folder); this.locks.push(entry);
    let done = false;
    return () => { if (done) return; done = true; this.locks.splice(this.locks.indexOf(entry), 1); this._pump(); };
  }

  // The user decided about an undo copy, or main dropped an old one: the board no longer offers Undo.
  setSnapshot(id, snapshot) {
    const t = this.tasks.find(x => x.id === id);
    if (!t) return;
    t.snapshot = snapshot;
    this._emit(t);
    this._save();
  }

  // Look only: nothing queued may start; running ones carry on. Returns the cancelled tasks.
  cancelQueued() {
    const queued = this.tasks.filter(t => t.status === 'queued');
    for (const t of queued) this.cancel(t.id);
    return queued;
  }

  // On quit: nothing queued may start while the running ones are being killed.
  cancelAll() {
    this.stopping = true;
    for (const t of this.tasks) this.cancel(t.id);
  }

  // Starts queued tasks in order while slots are free. A task without a worktree waits (and says why) while its
  // folder is busy; tasks behind it that don't touch that folder may go first.
  _pump() {
    while (!this.stopping && this.tasks.filter(t => t.status === 'running').length < this.maxRunning) {
      const t = this.tasks.find(x => x.status === 'queued' && !(!x.worktree && this.busy(x.folder)));
      if (!t) break;
      this._run(t);
    }
    for (const t of this.tasks) {
      if (t.status !== 'queued') continue;
      const last = !t.worktree && this.busy(t.folder) ? WAIT_FOLDER : 'queued';
      if (t.last !== last) { t.last = last; this._emit(t); }
    }
  }

  _run(t) {
    const why = this.canRun(view(t));
    if (why) return this._finish(t, 'cancelled', `not started: ${why}`);
    t.status = 'running'; t.startedAt = Date.now(); t.last = 'starting';
    if (t.worktree || !this.undo || t.noUndo) return this._spawn(t);
    // In place: copy the folder first. Cancelled meanwhile: the copy is dropped and nothing runs.
    t.last = 'saving a copy for undo';
    this._emit(t);
    const token = t.runToken = {};
    let taking;
    try { taking = Promise.resolve(this.undo.take(view(t))); } catch (err) { taking = Promise.reject(err); }
    taking.catch(err => ({ skipped: `could not copy the folder: ${err.message}` })).then(snap => {
      if (t.runToken !== token || t.status !== 'running') { if (snap?.dir) this.undo.drop(snap); return; }
      if (!snap || snap.skipped) {
        t.snapshot = { skipped: snap?.skipped || 'no copy was made' };
        t.blocker = `This folder isn't a git repository and Buddy couldn't keep an undo copy (${t.snapshot.skipped}). Choose Run without undo to go ahead anyway, or put the folder under git so each task gets its own worktree.`;
        return this._finish(t, 'blocked', t.blocker);
      }
      t.snapshot = snap;
      this._spawn(t);
    });
  }

  _spawn(t) {
    const b = this.backends[t.backend] || this.backend;
    let exe, args;
    try { exe = this.exe(b); args = b.args(t); } catch (err) { return this._finish(t, 'failed', err.message); }
    const parse = b.parser ? b.parser() : b.parseEvent;
    const child = t.child = this.spawnFn(exe, args, { cwd: t.workdir || t.folder, env: b.env(process.env), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.log(`agent ${t.id} running pid=${child.pid}`);
    this._emit(t);
    this._save();
    child.stdin.on('error', () => {});
    child.stdin.end(b.prompt(t));
    let errTail = '';
    child.stderr.on('data', d => { errTail = (errTail + d).slice(-2000); });
    createInterface({ input: child.stdout }).on('line', line => {
      if (t.child !== child) return;
      this.emit('line', view(t), line);
      const events = [].concat(parse(line) || []);
      for (const ev of events) {
        if (ev.files) { for (const f of ev.files) t.fileSet.add(relName(t.workdir || t.folder, f)); t.filesChanged = t.fileSet.size; t.files = [...t.fileSet].slice(0, MAX_FILES); }
        if (ev.kind === 'command') { t.commands.push({ command: ev.command, exit: ev.exit, ...(ev.tests ? { tests: ev.tests } : {}) }); if (t.commands.length > MAX_COMMANDS) t.commands.shift(); continue; }
        if (ev.kind === 'message') { t.summary = ev.text; t.last = clip(ev.text, 120); }
        else if (ev.kind === 'progress' || ev.kind === 'error') t.last = ev.kind === 'error' ? `error: ${ev.text}` : ev.text;
        else if (ev.kind === 'done') { t.completed = true; if (ev.usage) this.log(`agent ${t.id} usage: ${JSON.stringify(ev.usage)}`); }
        else if (ev.kind === 'failed') { t.failed = ev.text; t.last = ev.text; } // the card's status already says Failed
      }
      if (events.length) this._emit(t);
    });
    child.on('error', err => { if (t.child === child) this._finish(t, 'failed', err.message); });
    child.on('exit', code => {
      if (t.child !== child) return;
      if (code !== 0 && errTail.trim()) this.log(`agent ${t.id} stderr: ${errTail.trim().slice(-500)}`);
      const marker = endMarker(t.summary); // BLOCKED: / NEEDS YOU: wins over done and failed alike
      if (marker) { t.blocker = marker.reason; this._finish(t, marker.status, marker.reason); }
      else if (t.completed && !t.failed && code === 0) this._finish(t, 'done', t.last);
      else this._finish(t, 'failed', t.failed || (code !== 0 ? `exited with code ${code}` : 'stopped before finishing'));
    });
    t.timer = setTimeout(() => this._finish(t, 'failed', 'timed out after 15 minutes'), this.timeoutMs);
  }

  _finish(t, status, last) {
    if (!LIVE.includes(t.status)) return;
    clearTimeout(t.timer);
    const child = t.child; t.child = null;
    if (child && child.exitCode == null && child.pid) this.kill(child.pid, this.log);
    Object.assign(t, { status, last: last || t.last, endedAt: Date.now() });
    t.runToken = null;
    if (t.snapshot?.dir && this.undo) try { this.undo.settle(view(t)); } catch (err) { this.log(`agent ${t.id} undo record failed: ${err.message}`); }
    this.log(`agent ${t.id} ${status}: ${t.title}${t.summary ? ` | ${t.summary}` : ''}${status !== 'done' ? ` | ${t.last}` : ''}`);
    this._emit(t);
    this._save();
    this._pump();
  }

  _emit(t) { this.emit('update', view(t)); }

  _save() {
    if (!this.file) return;
    const data = { version: 1, tasks: this.tasks.map(t => { const o = {}; for (const k of SAVED) o[k] = t[k]; return o; }) };
    try { writeJsonAtomic(this.file, data, { space: 1 }); } // crash-safe, with a last good copy (src/jsonfile.js)
    catch (err) { this.log(`agents: save failed: ${err.message}`); }
  }
}

function view(t) { const v = {}; for (const k of PUBLIC) v[k] = Array.isArray(t[k]) ? t[k].slice() : t[k] && typeof t[k] === 'object' ? JSON.parse(JSON.stringify(t[k])) : t[k]; return v; }

// Tasks saved by an earlier run. Nothing from then is still running, so queued and running become cancelled.
// A file that doesn't parse is set aside and the last good copy loaded (src/jsonfile.js).
function loadTasks(file, log = () => {}) {
  const { data } = readJson(file, { log, valid: d => !!d && Array.isArray(d.tasks) });
  const list = Array.isArray(data?.tasks) ? data.tasks : [];
  return list.filter(t => t && typeof t.id === 'string' && typeof t.title === 'string').map(t => {
    const o = {}; for (const k of SAVED) o[k] = t[k];
    o.files = Array.isArray(o.files) ? o.files.filter(f => typeof f === 'string').slice(0, MAX_FILES) : [];
    o.filesChanged = Number(o.filesChanged) || o.files.length;
    o.worktree = o.worktree && typeof o.worktree === 'object' && o.worktree.worktree ? o.worktree : null; o.workdir = o.worktree?.workdir || ''; o.resolved ||= '';
    o.commands = Array.isArray(o.commands) ? o.commands.filter(c => c && typeof c.command === 'string').slice(-MAX_COMMANDS)
      .map(c => ({ command: c.command, exit: typeof c.exit === 'number' ? c.exit : null, ...(c.tests && Number.isFinite(c.tests.total) && Number.isFinite(c.tests.failed) ? { tests: { total: c.tests.total, failed: c.tests.failed } } : {}) })) : [];
    o.review = o.review && typeof o.review === 'object' && Array.isArray(o.review.gaps) ? o.review : null; o.followUpOf ||= '';
    o.backend = typeof o.backend === 'string' && o.backend ? o.backend : 'codex'; o.summary ||= ''; o.last ||= ''; o.tier ||= 'standard'; o.model ||= ''; o.effort ||= '';
    // Tasks saved before linked history: each is its own first attempt.
    o.parentId ||= ''; o.rootId ||= o.id; o.attempt = Number(o.attempt) || 1; o.origin ||= 'new'; o.note ||= ''; o.blocker ||= ''; o.context ||= ''; o.network = !!o.network;
    o.snapshot = o.snapshot && typeof o.snapshot === 'object' && (typeof o.snapshot.dir === 'string' || typeof o.snapshot.skipped === 'string') ? o.snapshot : null; o.noUndo = !!o.noUndo;
    if (!ENDED.includes(o.status) && !LIVE.includes(o.status)) o.status = 'failed';
    if (o.status === 'queued' || o.status === 'running') Object.assign(o, { status: 'cancelled', last: 'Buddy was closed', endedAt: o.endedAt || o.startedAt || null });
    return o;
  });
}

function killTree(pid, log) {
  const k = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  k.on('error', err => log(`taskkill failed: ${err.message}`));
}

module.exports = { overlaps, LIVE, ENDED, WAITING, endMarker, attemptContext, followUpSpec, buildExecArgs, agentEnv, agentPrompt, parseEvent, unwrapShell, validateAgentFolder, allowedAgentFolder, firstSentences, relName, reviewIntent, agentIntent, statusSpeech, gitDiff, reviewText, codexBackend,
  buildClaudeArgs, claudeEnv, parseClaudeEvent, claudeEdits, claudeModel, claudeBackend, localEnv, localBackend, BACKENDS, PROVIDERS, providerLabel, AgentManager };
