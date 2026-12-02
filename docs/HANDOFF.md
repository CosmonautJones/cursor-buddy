# Cursor Buddy: verified handoff

Updated 2026-12-01 after merging four pieces of work into `main`: permissions (PR #3), follow-ups and linked reruns (PR #1), Buddy's evidence-based review of agent results (PR #4), and this handoff (PR #2). The first version was written against `9f68eac`; §3 now describes the merged `main`. Everything under "Verified current state" was read in the source or run with `node --test` on Linux. **Nothing here has been tried in the running Electron app on Windows.**

Read `docs/SPEC.md` (binding owner decisions, especially §7.6, §8.2 and §8.7, and the 2026-12-01 sections on allowed folders, follow-ups and Buddy's check) and `README.md` before changing code.

## 1. Product vision

Cursor Buddy should be the user's dependable, user-controlled sidekick across development and everyday work, not just a launcher for agents. It helps the user make progress, coordinates delegated work, remembers task context, and advocates for the user when a result is incomplete or unsupported.

Principles a change must keep:

1. **The user decides what Buddy may touch.** Access is explained in plain words, defaults are safe, and nothing silently broadens it.
2. **Consequential actions always ask**: sending or publishing, deleting, purchasing, security or permission changes, discarding unsaved work. Buddy never handles passwords, payment details or other secrets.
3. **Work is resumable.** A finished, failed or blocked task can take a follow-up, more scope or a rerun after a blocker is fixed, with its history kept and linked. A rerun never silently inherits broader permissions.
4. **Delegation is visible.** A queue shows each task's lifecycle: queued, running, awaiting the user, blocked, completed, failed. Independent tasks run in parallel without conflicting edits.
5. **Buddy is a reviewer, not a relay.** It compares an agent's result with the original goal and the evidence (diff, tests, files) and pushes back on gaps. It never reports success on an agent's word alone.
6. **Providers are transparent.** ChatGPT (Codex) stays the default. Other providers (Claude Code, a local open model) are optional, clearly labelled, and chosen by the user.

## 2. Earlier claims that are not in the repository

Earlier conversations reported "permission validation and settings clarification" (82 tests), "task follow-up and rerun history" (87 tests) and a 181-test run, plus a handoff file being updated. On `9f68eac`:

- No commit, branch or PR adds permission validation beyond what is described below, and there is no follow-up or rerun-history code. Those test counts do not match any state of this repository (the suite has 423 tests).
- No handoff file existed in either repository before this one. Earlier handoffs live in the user's Obsidian vault (`02-Shared Work/Handoffs/`), which a cloud session cannot reach.

Treat those reports as work that was never pushed, or that happened in another checkout. If the user has that work locally, it should be pushed and compared with this document before anything is rebuilt.

## 3. Verified current state (merged `main`, 2026-12-01)

### 3.1 Access levels and approval (`src/policy.js`, `src/settings.js`, `src/main.js`, `src/panel/view.js`)

- Four levels: `look` (Look only), `ask` (Ask every action), `plan` (Ask once per task), `auto` (Autopilot). **The default for a new install is now `plan`** (`settings.js` `DEFAULTS.access`). A level the user already saved, Autopilot included, is kept.
- `decide()` returns `block | ask | run-shown | run`. Look only blocks everything. A risky action returns `ask` at every level, including Autopilot. `src/policy.js` was not changed by this work.
- Risk comes from the model's `!` flag or the local `riskOf()` (consequence words on step labels, damaging typed commands, risky keys; agent tasks judged by title and full instructions).
- Raising to Autopilot by voice needs a confirmation; lowering applies at once. Switching to Look only cancels queued agent tasks.
- Secrets: `typeRefusal()` refuses typing into password fields and credential-looking text when the field can't be checked.
- The panel explains each level in plain words (`ACCESS_HELP` in `src/panel/view.js`) and states what always asks (`ACCESS_ALWAYS`: sending, deleting, paying, installing, security changes and discarding work, and never typing into password fields).

Remaining gaps: the risk check is still a keyword heuristic plus the model's flag; no per-app or per-site allow/deny list.

### 3.2 Agent folders and capabilities (`src/agents.js`, `src/settings.js`, `src/main.js`)

- `agentFolders`: up to 10 folders the user added (deduplicated case-insensitively); `agentFolder` is the one new tasks use and is always in the list. Panel → Tasks adds (`agents:pick-folder`), switches (`agents:use-folder`) and removes (`agents:remove-folder`); `settings:set` cannot change folder keys.
- `allowedAgentFolder()` = in the list **and** `validateAgentFolder()` (refuses relative paths, drives, home, Windows, Program Files, Buddy's data, the vault, Codex home, and checks junction/symlink targets). `startAgent` runs it at every start, so retries and follow-ups can't run in a removed folder.
- `agentNetwork` defaults to `false`; a task's network is `task.network && current setting`.
- Codex flags (`buildExecArgs`), the environment allowlist (`agentEnv`) and per-task git worktrees are unchanged from `9f68eac`.

Removing a folder (or a vault change that makes it protected) now also stops what is already there: see §3.6.

### 3.3 Tasks, queue, follow-ups and review (`AgentManager` in `src/agents.js`, `src/agent-review.js`)

- Statuses: live `queued`, `running`; ended `done`, `failed`, `blocked`, `needs-you`, `cancelled`. The agent prompt asks for a final message opening with `BLOCKED:` or `NEEDS YOU:`; `endMarker` turns that into the state and keeps the reason as `blocker`. Codex `exec` can't pause, so needs-you is an ended state that waits for a follow-up. Up to `agentMaxRunning` (1 to 3, default 2) run in parallel, each in its own worktree; the rest queue.
- **Linked history.** Each task has `rootId`, `parentId`, `attempt`, `origin` (`new` | `rerun` | `followup`), `note`, and `followUpOf` (= `parentId`). `chain(id)` lists the attempts; a new attempt's prompt carries `attemptContext` (the newest three attempts' outcomes, blockers, summaries and files). All persist in `agents.json`.
- **Retry, Follow up and Send back all go through `followUpSpec`.** It refuses while the task is live, when the active agent folder isn't the task's folder, or when that folder now fails `allowedAgentFolder`. Network is `parent.network && setting`; a follow-up that asks for network the earlier attempt lacked needs the setting on and is marked risky, so every level asks. A task whose worktree still waits for merge or discard is **continued in that same worktree and branch** (`followUpSpec` carries `worktree`; `continuedWorktree` in `main.js` re-checks it is the parent's, still undecided, under Buddy's worktree root and on disk; the parent becomes `resolved: 'continued'` once the new attempt starts, and Merge/Discard move to the new attempt). The approval label says `continues buddy/<branch>`. **No retry or follow-up gains broader access than the user grants now.**
- **Buddy's check** (`reviewTask`, pattern-based, no model turn) runs on every done or failed task, using the summary, recorded commands with exit codes and test counts, changed files and git's real change count. Verdict `ok`, `check` (a claim without evidence: changes or passing tests claimed but not shown, a failing, empty, masked or unrecorded test run, a failing last command, network needed but off, a named file never touched) or `incomplete` (failed, or the summary admits missing work). A doubtful result is never announced as plain success: Buddy speaks the first gap, the result card reads *Needs a check* / *Not finished*, and "follow up" (voice) or **Send back** (Tasks tab) offers a follow-up whose instructions add the gaps and a demand for verified evidence (`reviewNote`).
- **How the check reads evidence (2026-12-01 accuracy pass).** Prose is read clause by clause: an admission counts only when it isn't negated ("nothing was skipped"), isn't an adjective ("the blocked users list", "previously skipped test"), and, unless it is first person or a bare report ("I couldn't…", "Could not verify…"), isn't describing behavior ("fixed the bug where tests could not run", "the form cannot be submitted empty"). "todo" counts only as left-behind work ("left a TODO", "two TODOs remain"), never as a product ("add a todo list page"). A test run is a command whose *program* is a runner (`isTestCommand`, through `cd … &&`, `npx`, `cross-env`, env vars), so `cat jest.config.js` or `npm install -D vitest` is not one. Each test run keeps its counts (`testCounts` for node:test, jest, vitest, mocha, pytest, go, cargo, dotnet, Pester, PHPUnit, RSpec; never the raw output), so a run that selected **zero tests** or had failing tests piped to an exit-0 `tail` is flagged; `|| true`, `--passWithNoTests`, a pipe without `pipefail`, a filtered run without counts and an unrecorded exit are flagged too. A last `grep`/`diff` exiting 1 is not a failure. Library names (`Node.js`, `Next.js`) and files the task says not to touch are not "named files", and a short name (`a.js`) no longer matches inside a longer one (`data.js`).
- **Fixture suite**: `test/fixtures/agent-results.json` holds 38 realistic finished tasks, true and false positives, each with the exact verdict and the gaps that must (or must not) appear; `test/agent-review.test.js` runs them plus per-runner output samples. Add a case whenever a review is wrong in real use.
- **"Review the changes"** (the deeper model turn) now gets the task's original instructions as the goal, Buddy's evidence check, and the last commands with exit codes and test counts, not just title, summary and diff (`reviewText`); MODE: review asks whether the diff meets the goal. It reviews the task on the result card when one was just shown, else the newest ended task.
- Panel → Tasks: Blocked / Needs you sorted under running, attempt numbers, "Buddy's check" gap list, and Cancel, Open folder, View summary, Merge, Discard, Retry / Run again, Follow up (note plus opt-in network), Send back.

How the follow-up and review branches were combined (merge commit on `main`): both had built a "follow up" path. The review's follow-up now calls the same `offerFollowUp` → `followUpSpec` path as the user's Follow up, so it gets linked history and the permission rechecks. The panel "busy" check moved from `offerFollowUp` into the panel IPC handlers so the voice "follow up" (which runs inside its own turn) still works.

Remaining gaps: the automatic check reads evidence, not code, so a wrong result that looks complete can pass ("review the changes" is the deeper model check, on request); it can't tell whether tests ran *after* the last edit, because Codex events don't interleave edits and commands in a way we keep; wording it has never seen can still slip through either way (add a fixture); overlapping edits between parallel tasks are only caught at merge time (tasks without a worktree take turns per folder, §3.6).

### 3.4 Providers (`src/codex.js`, `src/brains.js`, `src/agents.js`, `src/claude.js`, `src/local-model.js`)

- The voice brain is `codex app-server` signed in with ChatGPT. Owner rule (SPEC intro and §3 non-goals): **sign-in only, never an API key**, extended on 2026-12-01 to the user's own Claude Code sign-in for agents, and to a local open model the user hosts (no key, no paid API).
- `brains.js` picks talk, think and agent-tier models from the plan's own model list, with fallbacks.
- Agents run on one of three backends (`BACKENDS` in `src/agents.js`), each `{ id, label, network, commands, exe(), args(task), env(env), prompt(task), parseEvent(line) }`:
  - **ChatGPT (`codex`, default, unchanged):** `codex exec` in the measured `workspace-write` sandbox; commands, tests and (if allowed) network.
  - **Claude Code (`claude`, opt-in):** `claude -p --restricted` with only Read/Edit/Write/Glob/Grep, `--permission-mode dontAsk`, no MCP, no session kept. No commands or web: Claude Code has no command sandbox on Windows, so this is what keeps it in the folder and offline. Network is never on for it. The env allowlist drops every Anthropic key and token, so it uses only the user's own `claude` sign-in.
  - **Local model (`local`, opt-in, draft PR, 2026-12-01):** the same `codex exec`, sandbox flags, prompt and parser as ChatGPT, with the model calls sent to a server the user hosts (Ollama, LM Studio, anything with an OpenAI **Responses API** `/v1/responses`): `model_providers.buddy_local` with that `base_url`, no ChatGPT sign-in, no key, no reasoning effort, and Codex analytics and feedback off. So local tasks can run commands and tests in the OS sandbox, the network setting means the same thing, and Buddy's review gets real commands and exit codes. Address rules (`validateLocalEndpoint`): only this PC (`localhost`, `127.x`, `::1`) unless *Allow a model on my home network* (`localModelAllowLan`, off) also allows private addresses; never a public one. Checked when the task is offered (the approval label says `· local model <name>`), again at start (refused if Settings changed since approval), and again where the command line is built (a hand-edited file fails the task before spawn). Follow-ups always re-pick the model and address from today's Settings. `localEnv` adds `localhost,127.0.0.1,::1` to `NO_PROXY`. Settings → Tasks → *Local model* shows *Model server*, *Model* and **Check** (lists the server's models). Voice turns stay on Codex: they need vision and a fast first token.
- Choice: Settings → Tasks → *Agents run on* (`agentProvider`, default ChatGPT), with a note on what Claude Code can't do and whether it is installed. Per task: a `claude:` TASK tag when the user asks for Claude, the approval label (`· Claude Code`), the provider on every card, and a provider pick in Follow up (Retry keeps the task's own).
- Same rules and evidence: folder checks, worktrees, approval, BLOCKED / NEEDS YOU, changed files and Buddy's review all run unchanged. Claude tasks record no commands (none can run), so a task that asked for tests gets "You asked for tests, but it never ran any".
- Measured on Linux with Claude Code 2.1.333: a write outside the folder was refused, Bash didn't exist, a write inside worked (`test/fixtures/claude-stream.jsonl`). Details: SPEC "Claude Code as a second agent provider".
- Local model measured on Linux with Codex CLI 0.172 against a stub Responses server (`test/fixtures/local-codex.jsonl`, and an opt-in live test that runs the real CLI through `AgentManager`: `BUDDY_E2E_CODEX=<codex binary> node --test test/local-model.test.js`): a command wrote a file in the folder, a failing command was recorded with its exit code, a write outside the folder was refused by the sandbox, and no `Authorization` header was sent. Codex 0.172 rejects `wire_api = "chat"`, so a server without `/v1/responses` won't work. Honest limit: small local models (7 to 30 B) often miss steps or stop early on real coding work; Buddy's review treats their claims like any other. Details: SPEC "Local open models as a third agent provider".

### 3.5 Tests

`node --test` on Linux (Node 22, no `npm install`), after each merge into `main` on 2026-12-01:

| State | Tests | Pass | Fail |
|---|---|---|---|
| `main` before (`9f68eac`) | 423 | 418 | 5 |
| + permissions | 430 | 425 | 5 |
| + follow-ups | 442 | 437 | 5 |
| + review (with 2 new tests for the combined follow-up path) | 453 | 448 | 5 |
| + CI and Windows fixes (PR #5) | 453 | 453 | 0 |
| + task safety (PR #8) | 475 | 475 | 0 |
| + review accuracy (PR #6: fixture suite, runner counts, continue unmerged worktree) | 517 | 517 | 0 |
| + Claude Code provider (PR #7: `test/claude-provider.test.js`, stubbed CLI) | 529 | 529 | 0 |
| + local open model provider (draft PR: `test/local-model.test.js`, stub HTTP server; the live Codex test is skipped unless `BUDDY_E2E_CODEX` is set, and passed when set) | 541 | 540 | 0 (1 skipped) |

The five failures before PR #5 were test and path assumptions, fixed by PR #5 (CI and 0.8.0 release):

| Test | Cause | Fix |
|---|---|---|
| `agents.test.js`: AgentManager passes only an allowlisted environment | Asserts a `SystemRoot` key, which only exists on Windows | The test sets `SystemRoot` when the OS has none; the allowlist check is unchanged |
| `worktree.test.js`: prepareWorktree, 2× mergeWorktree, removeWorktree | `prepareWorktree` ran `path.win32.normalize` on the repo path, turning `/tmp/...` into `\\tmp\\...` | `path.normalize` (identical on Windows) |
| (same tests, then) | Outside Windows the `node_modules` link is a symlink, which the `node_modules/` ignore rule doesn't cover: it counted as a change and `mergeWorktree` committed it into the user's repo | `worktreeChanges` skips the `node_modules` link and `mergeWorktree` unstages it before committing (an exclude pathspec broke `git add` on Windows, where the junction is ignored); a new assertion checks the merge commit holds no `node_modules` |
| (Windows CI) | When the folder and git's top-level path were spelled differently (8.3 short name like `RUNNER~1`, a symlink), the agent's work subfolder fell back to the worktree root | `prepareWorktree` asks git for the subfolder (`rev-parse --show-prefix`); the test compares real paths |

After the fix, `node --test` on Linux: **453 tests, 453 pass** (2026-12-01). CI on PR #5: **453/453 on `windows-latest` and `ubuntu-latest`**, and the Windows smoke launch passes (2026-12-01).

Not verified: anything needing Electron, the Windows input helper, a live Codex sign-in, a Claude Code run on Windows, a real Ollama or LM Studio server, or the vault. No interactive desktop check was done on the merged code. The Tasks tab with the provider picker was rendered in Chromium with a stubbed `window.buddy` only.

### 3.6 Task safety and data reliability (PR #8, merged 2026-12-01)

Verified by `node --test` on Linux only; **not tried in the Electron app or on Windows.**

- **Removed folders stop their tasks.** `AgentManager` takes `canRun(task)` (main wires `agentFolderProblem`). It is asked before every start, so a task queued for a slot never starts in a folder that has since been removed, and `recheck()` runs when `agentFolders` or `vaultPath` change: queued tasks there are cancelled first, then running ones are killed (`last` says `stopped: <why>`). An agent offer still waiting for approval in that folder is withdrawn (`stopDisallowedAgents` in `main.js`). Merge into a folder that is no longer allowed is refused; Discard still works.
- **Non-git folders take turns.** A task without a worktree (the folder isn't a git repo, the repo has no commit, or `worktree add` failed) never runs at the same time as another one in the same or a nested folder; the waiting card says `waiting: another task is changing this folder`, and tasks in other folders go ahead. `lock(folder)` holds a folder during a merge; `busy(folder)` refuses Undo or Merge while an in-place task runs there. Worktree tasks still run in parallel.
- **Undo for in-place tasks** (`src/snapshot.js`). Before such a task starts, Buddy copies the folder to `<userData>/snapshots/<task id>` (agents can't write there) and records sizes and times; when it ends, it records them again. The Tasks tab shows **Undo** and **Keep** ("undo it" / "discard it" by voice; "merge it" keeps). Undo puts back edited and deleted files and removes new files and empty new folders, and **leaves alone any file changed again after the task ended** (reported, never overwritten). It never writes through a symlink or junction or outside the folder. `.git` and `node_modules` are not copied or undone. A task that changed nothing drops its copy. At most 10 copies / 2 GB are kept; older ones are dropped (shown as kept) and logged.
- **Too big to copy asks instead.** Over 5,000 files or 500 MB, the task ends **blocked** with the reason and two ways forward: put the folder under git, or **Run without undo**, a rerun through `followUpSpec({ noUndo })` that is marked risky so every access level asks, and that a later retry does not inherit.
- **Crash-safe saves** (`src/jsonfile.js`). `settings.json`, `history.json`, `agents.json`, `reminders.json` and `learned.json` are written to a flushed temp file and renamed into place, with the previous version kept as `.bak`. A file that doesn't parse or has the wrong shape is kept as `<name>.corrupt-<time>` and the `.bak` loads; with no good copy, settings fall back to the safe defaults (Ask once per task, no agent folders, network off). Settings save failures are logged instead of silently swallowed.

Limitations: undo compares size and modified time, not content; a cancelled agent's process tree is killed asynchronously, so a write in its last moment can land after the end record (Undo then reports that file as changed since). Buddy's check (`reviewTask`) still gets no change count for in-place tasks; `snapshot.changes()` could provide one.

Tests: `test/jsonfile.test.js`, `test/snapshot.test.js`, `test/agent-safety.test.js` (new); `test/agents.test.js` and `test/followups.test.js` give parallel in-place tasks separate folders; `test/learned.test.js` expects a corrupt file to recover from `.bak`. Linux `node --test`: **475 tests, 470 pass** on the branch; **475/475** once merged with the CI fixes (2026-12-01).

### 3.7 CI and releases (PR #5, merged 2026-12-01)

- **CI** (`.github/workflows/ci.yml`): `node --test` on `windows-latest` and `ubuntu-latest` for every push to `main` and every PR, then a smoke launch on Windows (`npm ci`, `scripts/smoke-launch.mjs`: passes when the main process logs `Cursor Buddy started` and is alive 8 s later; fails on an early exit, an uncaught error or a timeout). Checked locally on Linux under Xvfb: it passes, with the speech models failing to download as expected offline.
- **Release** (`.github/workflows/release.yml`): on a `v*.*.*` tag or by hand. Checks the tag against `package.json` and that `CHANGELOG.md` has the version, runs the tests, builds the NSIS installer, verifies `latest.yml` and (when a certificate is configured) the Authenticode signature, writes `SHA256SUMS.txt`, and uploads an artifact. Publishing is opt-in (`publish` input) behind the `release` environment's approval and only ever creates a **draft** in `cursor-buddy-releases`; auto-update reads only published releases.
- **Signing**: `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` secrets, used by electron-builder. Unset means an unsigned build with a warning. Modern certificates often can't be exported as `.pfx`; Azure Trusted Signing needs a small build-step change (see `docs/RELEASING.md`).
- `package.json` is at **0.8.0** and `publish.releaseType` is now `draft`, so even a local `npm run release` can't ship without pressing Publish.
- **Not verified**: the Release workflow has not run yet (actionlint is clean; CI has run green), the installer build was not run (needs Windows), and no installed 0.8.0 has been tried. Only release so far: v0.7.0 (2026-11-06), unsigned.

### 3.8 Performance and UX audit (branch `claude/project-thread-h1dj2w`, 2026-12-02)

Measured on Linux in a cloud container (4 cores, no GPU: Xvfb with software rendering, Electron 45), the speech models unable to download (Hugging Face blocked) and Codex not installed, so onboarding was open. Medians of 5 launches (`scripts/perf-probe.mjs`) and 3 runs (`scripts/board-probe/`).

| | Before | After |
|---|---|---|
| Startup, process start to engine / overlay / panel loaded | 416 / 398 / 387 ms | 380 / 386 / 368 ms |
| Memory, all Electron processes (PSS) | 494 MB | 474 MB |
| Idle CPU, 15 s after start (sum over processes) | 109% of one core | 9.8% |
| Idle CPU with 50 saved tasks (20 blocked or needs-you) | 108% | 9.0% |
| Main process per agent update, 50 tasks | 2.2 ms | 0.7 ms |
| Panel renderer busy, 12 updates/s, panel shown | 13 to 14% | 7 to 8% |
| Same, panel hidden | 3.8 to 4.5% | 0.4 to 0.6% |
| A board message after the next agent update | gone | kept |

What changed and why:
- **Idle redraws** (`src/overlay/overlay.js` `frameWanted`, `active()` in `marks.js` and `tracer.js`): the overlay redrew its full-screen transparent canvas every frame forever; almost all of the idle cost was the GPU process compositing it. Now anything from main or still animating draws at full rate for a second; after that an idle visible buddy redraws at 15 fps (enough for the breath) and a hidden one stops after one clear frame. Running agents, marks, user ink, the action ghost, flights, captions and teaching keep full rate. The idle CPU numbers are exaggerated by software rendering; on a Windows GPU the saving is real but smaller and has not been measured.
- **Task list traffic** (`onAgentUpdate`, `buddyState`, `boardCounts` in `src/main.js`): one `agents.list()` per update instead of three, sent only to the panel (the engine and overlays never used it).
- **Board rendering** (`src/panel/panel.js`, `PanelView.boardList` in `view.js`): at most one render per frame, none while the panel is hidden (it catches up on `visibilitychange`), the 1 s elapsed-time tick only while shown, and more than 12 ended tasks fold behind *Show older*.
- **UX fixes found driving the panel** (Playwright on the real app, screenshots in `docs/img/audit-2026-12-02/`): board action messages went into the counts line and were wiped by the next update (now `#board-note`); old attempts offered Send back, Retry and Follow up, which could fork a second chain (now only the newest attempt, the rest say "Continued in attempt N", and a followed-up blocked or needs-you attempt sinks with the ended tasks); the status line cut off "followed up (attempt 2)" and the provider (now wraps between parts); needs-you tasks say *Answer* / *Send answer*; the whole Claude Code note turned red when only its first sentence was the problem (`providerProblem`); a speech-model download failure in Setup said only "Failed" with no way forward (now a plain reason and *Try again*, `engine:reload` in main, which reloads only after a failure).
- **Measurement**: main logs `startup: ready …, engine …, overlay …, panel … ms` once (BUDDY_PERF=1 adds memory and CPU every 10 s), read by `scripts/perf-probe.mjs`.

No security default, permission check or approval path changed. Tests: `test/perf-ux.test.js` (new); `node --test` on Linux: **550 tests, 549 pass, 1 skipped** (the skip is pre-existing).

Not verified: anything on Windows (real GPU, mica, multi-monitor overlays, the tray), the speech models actually loading (and their memory), a real agent run, and how 15 fps idle breathing looks on a real display. Startup is already well under half a second here and was not a target.

## 4. Next steps, in order

1. **Check §3.8 on Windows**: idle CPU and GPU in Task Manager with Buddy idle (compare with 0.8.0), that the buddy still follows the cursor smoothly and breathes, that a hidden buddy (Always show off) reappears at once on a turn, and the Tasks tab with many tasks. `node scripts/perf-probe.mjs` prints the startup line and Electron's own memory and CPU there.
2. **Try the merged build in the Electron app on Windows**: new-install default (Ask once per task), the access help text, adding/switching/removing agent folders, a task that ends blocked or needs-you, Follow up with a note, Retry after removing its folder (should be refused), and a doubtful result being announced as *Needs a check* and sent back.
3. **Try §3.6 on Windows**: remove a folder while a task runs and while one is queued; run two tasks in one non-git folder (they should take turns); Undo after an agent edits, deletes and creates files, with one file edited by hand afterwards; a folder over 5,000 files ending blocked, then Run without undo; a hand-corrupted `settings.json`.
4. **Release 0.8.0** now that PRs #5 to #8 are merged: follow `docs/RELEASING.md` (draft release, install it on Windows, then Publish). Travis sets up the `release` environment, `RELEASES_TOKEN` and, if available, a signing certificate first.
5. **Earlier conflict warnings**: when parallel tasks share a work folder, compare changed-file lists as they arrive and warn on overlap before merge.
6. **Deeper review automatically for risky tasks**: "review the changes" now judges the diff against the goal on request; consider running it automatically when `reviewTask` says `check` on a large diff, keeping the pattern check as the always-on floor.
7. **Claude Code on Windows** (built, see §3.4 and §5): run one task with `agentProvider: claude` and check the flags are accepted by the installed CLI, a write outside the folder (also through a junction) is refused, and the card, review and merge work. Optionally let Buddy's check say "Claude Code can't run tests" instead of only "never ran any".
8. **Local model with a real server** (built, see §3.4): install Ollama (0.13 or newer, for `/v1/responses`) or LM Studio, pull a tool-calling model with at least a 32 K context (for example a Qwen coder model), pick *Local model*, press Check, and run one small task on Windows. Record which models finish the task, whether Codex's large system prompt fits, and how long a turn takes; if `/v1/responses` tool calls fail for a server, say so in the panel note rather than adding a second agent loop.

## 5. Claude Code CLI: the second provider (built 2026-12-01)

Built as planned below, with one decision the plan left open: **file tools only**. Claude Code has no command sandbox on Windows, so instead of trusting `--allowedTools` patterns for shell commands, the backend gets no command or web tools at all. That keeps the "folder only, network off unless allowed" rule without a new sandbox, at the cost of no tests or scripts on Claude tasks. Where the choice lives: both a setting (`agentProvider`) and per task. The original plan, kept for reference:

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

Claude Code provider (PR #7, merged 2026-12-01): `src/claude.js` (new), `src/agents.js`, `src/settings.js`, `src/prompt.js`, `src/actions.js`, `src/main.js`, `src/panel/panel.html`, `src/panel/panel.js`, `src/panel/view.js`, `docs/SPEC.md`, `docs/HANDOFF.md`, `README.md`, tests `test/claude-provider.test.js` (new), `test/fixtures/claude-stream.jsonl` (new), `test/prompt.test.js` (prompt budget +40 characters for the `claude:` tag). When merged on top of PRs #8 and #6, two Claude tests moved to separate folders (PR #8 makes in-place tasks in one folder take turns) and the review-mode prompt line from PR #6 was shortened to stay within budget.

Local open model provider (draft PR, 2026-12-01): `src/local-model.js` (new), `src/agents.js`, `src/settings.js`, `src/prompt.js`, `src/actions.js`, `src/main.js`, `src/panel/panel.html`, `src/panel/panel.css`, `src/panel/panel.js`, `src/panel/view.js`, `docs/SPEC.md`, `docs/HANDOFF.md`, `README.md`, tests `test/local-model.test.js` (new), `test/fixtures/local-codex.jsonl` (new), `test/claude-provider.test.js` (provider list and panel option), `test/prompt.test.js` (prompt budget +70 characters for the `local:` tag).

Merged into `main` on 2026-12-01: `README.md`, `docs/SPEC.md`, `docs/HANDOFF.md`, `src/actions.js`, `src/agent-review.js` (new), `src/agents.js`, `src/events.js`, `src/main.js`, `src/overlay/text.js`, `src/panel/panel.css`, `src/panel/panel.html`, `src/panel/panel.js`, `src/panel/view.js`, `src/policy.js` (approval label only), `src/settings.js`, `src/vault.js`, and tests `test/agent-review.test.js` (new), `test/agents.test.js`, `test/followups.test.js` (new), `test/panel.test.js`, `test/settings.test.js`.

CI and release (PR #5, merged 2026-12-01): `.github/workflows/ci.yml`, `.github/workflows/release.yml` (new), `scripts/smoke-launch.mjs` (new), `CHANGELOG.md` (new), `docs/RELEASING.md` (new), `package.json`, `package-lock.json`, `README.md`, `src/worktree.js`, `test/worktree.test.js`, `test/agents.test.js`.

Key files for the next agent: `src/policy.js`, `src/settings.js`, `src/agents.js`, `src/agent-review.js`, `src/worktree.js`, `src/main.js` (agent wiring: `startAgent`, `settleAgent`, `showResultCard`, `offerFollowUp`, `offerReviewFollowUp`), `src/panel/panel.js` and `view.js`.
