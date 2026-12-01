# Changelog

Release notes for Cursor Buddy. The release workflow copies the section for the version being built into the
GitHub release, so keep one `## [x.y.z] - YYYY-MM-DD` heading per version (`Unreleased` until it ships).

## [0.8.0] - Unreleased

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

### Reliability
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
