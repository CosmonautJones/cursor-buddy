// Finds the user's own Claude Code CLI (`claude`) for the optional second agent provider. Buddy never installs it,
// never signs in for the user and never stores a key: the CLI uses the sign-in the user made with `claude` itself.
const { existsSync } = require('node:fs');
const { join } = require('node:path');

function claudeError(code, message) { return Object.assign(new Error(message), { code }); }

// BUDDY_CLAUDE_EXE wins; else claude.exe on PATH, else the native installer's %USERPROFILE%\.local\bin\claude.exe.
// Only a real .exe: an npm `claude.cmd` shim can't be started without a shell, and agents never run through one.
// exists is injectable for tests.
function findClaude(env = process.env, exists = existsSync) {
  if (env.BUDDY_CLAUDE_EXE) {
    if (exists(env.BUDDY_CLAUDE_EXE)) return env.BUDDY_CLAUDE_EXE;
    throw claudeError('NOT_INSTALLED', `BUDDY_CLAUDE_EXE points to a missing file: ${env.BUDDY_CLAUDE_EXE}`);
  }
  const dirs = (env.PATH || env.Path || '').split(';').filter(Boolean);
  if (env.USERPROFILE) dirs.push(join(env.USERPROFILE, '.local', 'bin'));
  for (const dir of dirs) {
    const exe = join(dir, 'claude.exe');
    if (exists(exe)) return exe;
  }
  throw claudeError('NOT_INSTALLED', 'Claude Code CLI not found. Install it from claude.com/claude-code, run claude once to sign in, or set BUDDY_CLAUDE_EXE.');
}

module.exports = { findClaude };
