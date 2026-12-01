# Cursor Buddy: verified handoff

Written 2026-12-01 against `main` at `9f68eac` ("Installer, auto-update and Codex download without npm", 2026-11-06), the only branch, with no open pull requests. Everything under "Verified current state" was read in the source or run on that commit. Anything not checked that way is labelled **unverified**.

Read `docs/SPEC.md` (binding owner decisions, especially §7.6, §8.2 and §8.7) and `README.md` before changing code.

## 1. Product vision

Cursor Buddy should be the user's dependable, user-controlled sidekick across development and everyday work, not just a launcher for agents. It helps the user make progress, coordinates delegated work, remembers task context, and advocates for the user when a result is incomplete or unsupported.

Principles a change must keep:

1. **The user decides what Buddy may touch.** Access is explained in plain words, defaults are safe, and nothing silently broadens it.
2. **Consequential actions always ask**: sending or publishing, deleting, purchasing, security or permission changes, discarding unsaved work. Buddy never handles passwords, payment details or other secrets.
3. **Work is resumable.** A finished, failed or blocked task can take a follow-up, more scope or a rerun after a blocker is fixed, with its history kept and linked. A rerun never silently inherits broader permissions.
4. **Delegation is visible.** A queue shows each task's lifecycle: queued, running, awaiting the user, blocked, completed, failed. Independent tasks run in parallel without conflicting edits.
5. **Buddy is a reviewer, not a relay.** It compares an agent's result with the original goal and the evidence (diff, tests, files) and pushes back on gaps. It never reports success on an agent's word alone.
6. **Providers are transparent.** ChatGPT (Codex) stays. A second provider is optional, clearly labelled, and chosen by the user.

## 2. Earlier claims that are not in the repository

Earlier conversations reported "permission validation and settings clarification" (82 tests), "task follow-up and rerun history" (87 tests) and a 181-test run, plus a handoff file being updated. On `9f68eac`:

- No commit, branch or PR adds permission validation beyond what is described below, and there is no follow-up or rerun-history code. Those test counts do not match any state of this repository (the suite has 423 tests).
- No handoff file existed in either repository before this one. Earlier handoffs live in the user's Obsidian vault (`02-Shared Work/Handoffs/`), which a cloud session cannot reach.

Treat those reports as work that was never pushed, or that happened in another checkout. If the user has that work locally, it should be pushed and compared with this document before anything is rebuilt.

## 3. Verified current state

### 3.1 Access levels and approval (`src/policy.js`, `src/settings.js`, `src/main.js`)

- Four levels: `look` (Look only), `ask` (Ask every action), `plan` (Ask once per task), `auto` (Autopilot). **The default is `auto`** (`settings.js` `DEFAULTS.access`; SPEC §8.2 records the change from `ask` in commit 53874fb).
- `decide()` returns `block | ask | run-shown | run`. Look only blocks everything. A risky action returns `ask` at every level, including Autopilot.
- Risk comes from two opinions, either one enough: the model's `!` flag and the local `riskOf()`. On-screen steps are judged by their label (`CONSEQUENCE` list: send, post, submit, publish, delete, buy, pay, install, password changes, grant, revoke, sign out, discard, overwrite, merge…), damaging typed commands (`DANGEROUS_COMMAND`: `rm -rf`, `git push`, `git reset --hard`, `format`, `drop table`, `curl | sh`…) and risky keys (Alt+F4, Ctrl+W, Ctrl+Q, Shift+Delete, Ctrl+Enter, plain Enter while the goal is sending). Agent tasks are judged by title **and** full instructions with a broader word list (`RISKY_WORDS`, which includes push, permissions, security, accounts, close).
- Raising to Autopilot by voice needs a confirmation; lowering applies at once (`voiceLevel` in `main.js`). Switching to Look only cancels queued agent tasks (`agents.cancelQueued()`); running ones carry on.
- Secrets: `typeRefusal()` refuses typing into a password field (Windows UI Automation), and refuses credential-looking text when the field can't be checked.
- The panel explains each level in one line (`ACCESS_NOTES` in `src/panel/panel.js`).

Gaps against the vision:

- **Autopilot is the default.** A new user can have Buddy click and type without asking for anything the heuristics don't flag. This is a safety-relevant default and an owner decision (SPEC §8.2); changing it back to `ask` or `plan` needs the owner's say-so.
- The risk check is a keyword heuristic plus the model's own flag. It can miss consequential actions with unusual labels (for example a "Confirm" button that sends). There is no per-app or per-site allow or deny list.
- The panel notes are one line each and don't say what is always asked regardless of level, or that agent tasks start without asking on Autopilot.

### 3.2 Agent folder and capabilities (`src/agents.js`, `src/main.js`)

- One setting, `agentFolder` (empty by default), chosen with a folder picker in Panel → Tasks. There is no list of allowed locations and no per-task folder.
- `validateAgentFolder()` refuses: no folder, relative paths, a whole drive, the user's home or a folder containing it, Windows and Program Files, and Buddy's own data, the vault and the Codex home (in either direction). It also checks the real target of junctions and symlinks. It runs when the folder is picked and again at every agent start (`startAgent`).
- `agentNetwork` defaults to `false`. A task's network is `task.network && current setting`, so turning the setting off also limits retries.
- Codex runs with a measured flag set (`buildExecArgs`): `workspace-write` sandbox scoped to the folder, `--ignore-user-config`, no MCP servers, no hooks, no apps, no web search, no `/tmp` or `%TEMP%`, `approval_policy="never"`, ChatGPT sign-in forced. SPEC §7.6 says not to weaken these.
- The agent's environment is an allowlist (`agentEnv`): API keys, tokens and `OPENAI_BASE_URL` never reach it.
- In a git repo each task gets its own worktree and branch `buddy/<id>-<stamp>` (`src/worktree.js`). The user merges or discards. Merge refuses over uncommitted user changes and aborts on conflict.

Gaps: a single folder; no read-only versus read-write choice; no explanation in the UI of what network access means beyond "best effort"; the agent's own prompt says "work only inside this folder" but enforcement is Codex's sandbox (Windows `unelevated` mode), which has not been re-measured since SPEC §7.2.

### 3.3 Tasks, queue and lifecycle (`AgentManager` in `src/agents.js`)

- Statuses: `queued`, `running`, `done`, `failed`, `cancelled`, plus `resolved` (`merged`, `discarded`, `empty`) once the user decides on a worktree.
- At most `agentMaxRunning` run at once (1 to 3, default 2); the rest queue in order. A 15-minute timeout fails a task.
- The last 50 tasks persist to `%APPDATA%\cursor-buddy\agents.json` with instructions, network and effort. Anything queued or running when Buddy closed loads as `cancelled` ("Buddy was closed").
- Panel → Tasks shows the board with Cancel, Open folder, View summary, Retry, Merge and Discard. A strip by the buddy shows counts. Completions are spoken. Voice: "how are the agents doing", "merge it", "discard it", "review the last agent's diff".
- **Retry** (`agents:retry`) offers the same title and instructions in the **same folder** through the current access level, like a new task. It revalidates the folder and ANDs network with the current setting, so it does not broaden permissions. It is refused on Look only.
- **Review**: "review the last agent's diff" sends the task's summary and a read-only `git diff` (8 KB cap) to a text-only model turn. It only happens on request.
- With vault memory on, each finished task writes a handoff note to the vault, and Dev mode feeds the newest three for the work folder into each turn.

Gaps against the vision:

- No **awaiting input** or **blocked** state. A Codex run either finishes or fails; a sandbox refusal shows up as `failed` with the last line.
- No **follow-up**: a retry cannot add scope or a note about what was fixed, and the new task is not linked to the old one (no `parentId`, no attempt count). History is only what the vault handoff and `agents.json` keep.
- No **automatic review**. Buddy announces "done" from the agent's own summary and exit code. Nothing compares the result with the goal, checks tests ran, or flags an empty or off-target diff before telling the user it's done.
- Parallel tasks avoid conflicting edits through separate worktrees, but two tasks touching the same files only conflict at merge time; nothing warns earlier.

### 3.4 Providers (`src/codex.js`, `src/brains.js`, `src/agents.js`)

- The voice brain is `codex app-server` signed in with ChatGPT. Owner rule (SPEC intro and §3 non-goals): **ChatGPT sign-in only, never an OpenAI API key.**
- `brains.js` picks talk, think and agent-tier models from the plan's own model list, with fallbacks.
- Agents go through a `backend` object `{ id, exe(), args(task), env(env), prompt(task), parseEvent(line) }`. Only `codexBackend` exists. `test/agents.test.js` already runs the manager on a fake backend, and each task records `backend`.

### 3.5 Tests

Run on Linux (Node 22.23.5, `node --test`, without `npm install`; the pure-logic suites need no dependencies), 2026-12-01:

```
# tests 423
# pass 418
# fail 5
```

The five failures, with the likely cause from reading the code (**needs confirmation on Windows**, where the app runs):

| Test | Likely cause |
|---|---|
| `agents.test.js`: AgentManager passes only an allowlisted environment | Asserts a `SystemRoot` key, which only exists on Windows |
| `worktree.test.js`: prepareWorktree creates a branch and worktree | `prepareWorktree` runs `path.win32.normalize` on the repo path, which turns `/tmp/...` into `\tmp\...` on Linux, so `git worktree add` fails and it returns `null` |
| `worktree.test.js`: mergeWorktree lands the agent's edits | same |
| `worktree.test.js`: mergeWorktree refuses over uncommitted changes | same |
| `worktree.test.js`: removeWorktree discards the work | same |

These are platform assumptions in the code or tests, not evidence of a Windows bug. Run `npm test` on Windows before changing them. If they pass there, consider making the tests skip on non-Windows (or making the path handling platform-aware) so the suite is green in CI.

Not verified in this pass: anything needing Electron, the Windows input helper, a live Codex sign-in, or the vault (`--selftest`, `--snapshot`, the probes in `scripts/`). No interactive desktop check was done.

## 4. Next steps, in order

Each step is small, testable and keeps the existing style (pure functions in `src/*.js` with unit tests, wiring in `main.js`). State owned files before editing; don't refactor unrelated code.

1. **Confirm the 5 failures on Windows** (`npm test`), then fix or platform-gate them so the suite is green everywhere.
2. **Clearer permissions UI.** Expand `ACCESS_NOTES` and the Tasks footer to say what each level does for screen actions and for agent starts, what always asks regardless of level, and what "Allow network" means. Ask the owner whether the default should move from `auto` to `plan`; don't change it without that answer.
3. **Follow-ups and linked reruns.** Add `parentId`, `attempt` and an optional `note` to tasks (`SAVED` and `PUBLIC` in `agents.js`). A follow-up builds the prompt from the original instructions, the previous summary and changed files, and the user's note ("I installed X, try again" or "also do Y"). It always uses the **current** folder validation and network setting, never the old task's, and goes through `policy.decide` like any new task, with `riskOf` run on the note too. Tests: the rerun can't widen network, a changed folder is revalidated, the chain is persisted and shown.
4. **Blocked and awaiting states.** Teach `parseEvent` (or a post-run check) to recognise a sandbox or permission refusal and mark the task `blocked` with the reason, so the board can offer "fix and rerun". Add `awaiting` only when a backend can actually pause for input; Codex `exec` with `approval_policy="never"` cannot.
5. **Buddy reviews before announcing.** After a task ends, run the existing review path automatically (summary plus `gitDiff`) and ask the model for a verdict against the original goal: met, partly met or not met, with the gaps. Speak that verdict instead of the agent's own summary, and offer a follow-up when it isn't met. Flag zero changed files or no test run as a gap. Keep it to one text turn per task.
6. **Earlier conflict warnings.** When two queued or running tasks share a work folder, compare their changed-file lists as they arrive and warn on overlap before merge.
7. **Claude Code CLI as a second agent backend** (see §5). Optional, off by default, chosen per task or as a setting, ChatGPT stays the default.

## 5. Claude Code CLI: the simplest second provider

Why this one: `AgentManager` already takes a backend object, so a second provider is one new object and a setting, with no change to the queue, worktrees, board or review. Claude Code (`claude`) has a non-interactive mode with streaming JSON events, much like `codex exec --json`.

What a `claudeBackend` needs (flags checked against `claude --help` for version 2.1.333 on 2026-12-01; **re-check on the user's installed version** and measure the sandbox on Windows before shipping):

- `exe`: find `claude` on PATH, like `findCodex`.
- `args(task)`: `-p` (print mode) with `--output-format stream-json`, `--model` from the tier, `--permission-mode` and `--allowedTools` / `--disallowedTools` to limit it to file edits and commands in the folder, `--strict-mcp-config` with no MCP config, `--setting-sources` limited so the user's own settings and hooks don't load (the same lesson as Codex's `--ignore-user-config`), `--no-session-persistence`. Run with `cwd` set to the worktree, and don't pass `--add-dir`.
- `env`: reuse the allowlist idea. Do **not** pass `ANTHROPIC_API_KEY` or other keys; use the user's Claude subscription sign-in, matching the owner's "sign-in, never an API key" rule. Confirm with the owner that the rule extends to this provider.
- `parseEvent(line)`: map stream-json events to the manager's `progress | message | error | done | failed`, and collect edited file paths from tool-use events for the board.
- `prompt(task)`: reuse `agentPrompt`.

Open questions for the owner and for measurement:

- Claude Code's sandboxing differs from Codex's `workspace-write`. Folder confinement must be measured on Windows (write outside the folder, delete outside it, network off) before it is offered, the same way SPEC §7.2 measured Codex. If it can't be confined as strictly, say so in the UI and keep it off by default.
- Where the choice lives: a setting `agentBackend: 'codex' | 'claude'` (default `codex`) shown on each board card, or a per-task choice. Either way the card must show which provider ran.
- Voice and vision stay on Codex. A second voice brain is a much larger change and isn't proposed here.

## 6. Files

This handoff adds `docs/HANDOFF.md` only. No source or test changed.

Key files for the next agent: `src/policy.js`, `src/settings.js`, `src/agents.js`, `src/worktree.js`, `src/brains.js`, `src/codex.js`, `src/main.js` (agent wiring around lines 1500 to 1745, access changes around 2000 to 2050), `src/panel/panel.html` and `panel.js`, and `test/agents.test.js`, `test/policy.test.js`, `test/worktree.test.js`, `test/settings.test.js`.
