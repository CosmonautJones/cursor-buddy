# Changelog

Release notes for Cursor Buddy. The release workflow copies the section for the version being built into the
GitHub release, so keep one `## [x.y.z] - YYYY-MM-DD` heading per version (`Unreleased` until it ships).

## [Unreleased]

### Performance
- The overlay stops redrawing 60 times a second when nothing is happening: idle, the buddy breathes at 15 fps,
  and a hidden buddy with nothing on screen doesn't draw at all. Anything that moves (the cursor, a turn, marks,
  running agents) still draws at full rate. Idle CPU in the Linux probe fell from about 109% to about 9% of one core.
- The task list is built once per agent update and sent only to the panel, which redraws at most once a frame and
  not at all while it is hidden. Main-process work per update fell from about 2.2 ms to 0.7 ms with 50 saved tasks.
- `buddy.log` records startup timings, and `scripts/perf-probe.mjs` and `scripts/board-probe/` measure startup,
  idle cost and the task board under load.

### Task board
- A message from a board action ("Follow-up offered…", a refusal) has its own line and no longer disappears
  with the next agent update.
- Only an attempt's newest try offers Send back, Retry and Follow up; older attempts say "Continued in attempt N",
  and a blocked or needs-you attempt that was followed up moves down with the finished tasks.
- More than 12 finished tasks fold behind **Show older**; tasks still waiting for a merge, undo or answer stay.
- Needs-you tasks offer **Answer** / **Send answer**, and the status line wraps instead of cutting off the attempt
  or the provider.

### Setup
- When the speech models fail to download, Setup says why in plain words and offers **Try again**.
- Only the problem in the Claude Code and local model notes is red; the explanation after it is plain text.

## [0.8.0] - 2026-12-02

### Access and permissions
- New installs start at **Ask once per task** instead of Autopilot. A level you already chose is kept.
- The panel explains each access level in plain words and lists what always asks at every level: sending,
  deleting, paying, installing, security changes and discarding work. Buddy never types into password fields.
- Agents work only in folders you add to a list (up to 10). Every start and retry re-checks the folder against
  that list and the protected locations, so a retry can't run in a folder you removed.

### Agent tasks
- **Follow up** and **Retry** on done, failed or blocked tasks. Each attempt links to the one before it and
  carries its history; it never inherits broader access, and network an earlier attempt lacked is always asked.
- Tasks that stop with `BLOCKED:` or `NEEDS YOU:` get their own states on the board, the strip, the result card
  and in voice status.
- Buddy checks every finished task against its instructions and evidence (commands and exit codes, changed
  files). A result that claims more than it shows reads *Needs a check* or *Not finished* instead of success,
  and **Send back** asks the agent for the missing evidence.

- Send back, Follow up and Retry continue an unmerged agent branch instead of asking you to merge or discard it first.
- Buddy's review reads results more accurately: it no longer treats descriptions or negations as admissions,
  recognises test runs by their program and keeps their counts, and flags runs that selected zero tests or hid failures.

### Providers
- **Claude Code** (optional): agent tasks can run on your own Claude Code sign-in, with file tools only. ChatGPT stays the default.
- **Local open models** (optional): agent tasks can use a model server on this PC (Ollama, LM Studio) in the same sandbox,
  with the same folder, network and approval rules.

### Reliability
- Removing an agent folder stops and cancels its tasks; a queued task never starts in a folder you took away.
- In folders that aren't git repositories, tasks take turns, and Buddy keeps a copy first so **Undo** can put back what the
  agent changed.
- Settings, history, tasks, reminders and lessons save crash-safely with a backup; a damaged file falls back to the last good copy.
- Merging an agent's worktree never commits the `node_modules` link into your repository, and the link no
  longer counts as one of the agent's changes.

### Releases
- Tests run on Windows and Ubuntu for every push and pull request, plus a smoke launch of the app on Windows.
- The installer is built in CI with SHA-256 checksums and is code-signed when a certificate is configured.
  Releases are created as drafts and go out only when published by hand.

## [0.7.0] - 2026-11-06

- Per-user Windows installer with auto-update from cursor-buddy-releases, and a Codex download that needs no npm.
- Buddy learns you: lessons, rules, recipes, familiarity and self-checks.
- Agents run in their own git worktree per task, with a result card and voice check-ins.
