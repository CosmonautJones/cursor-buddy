// Pure status -> user-facing text. status = { codex, codexDetail, stt, tts, sttPct, ttsPct, device }
// codex: starting | ready | restarting | signed-out | not-installed | error
// stt/tts: loading | downloading | ready | error

// Every short line the overlay shows or says outside a model turn (SPEC §9.6): human, one sentence, no key soup.
const HINTS = {
  missed: 'Sorry, I missed that.',
  tooLong: 'That took too long. Try again?',
  stopped: 'Okay, I stopped.',
  cancelled: 'Okay, cancelled.',
  noMic: "I can't hear your mic.",
  micSilent: 'Your mic sent no sound. Try again.',
  micWaking: 'Mic waking up…',
  waking: 'Still waking up…',
  password: "I don't type into password fields.",
  secret: "I don't type passwords or codes.",
  deepFail: "I couldn't finish thinking that through.",
  folder: 'Pick a folder for me to work in first.',
  escStops: 'Esc stops me any time.',
  failed: "I couldn't do that one.",
  sayYes: 'Say yes to do it, or Esc to cancel.',
  pasted: "Pasted the draft. Nothing's sent.",
  copied: 'Copied to the clipboard.',
  nothingAgain: 'Nothing to show again yet.',
  nothingKeep: 'Nothing to keep yet.',
  ruleSaved: 'Got it, from now on.', // Buddy learns you (SPEC §11)
  ruleRisky: "I'll still check before anything risky.",
  noted: 'Noted for next time.',
  knownRoute: 'I know this one.',
};

// What the overlay says when the hotkey is pressed but a turn can't run; '' when ready.
function hintFor(status, _settings) {
  const c = status.codex;
  if (c === 'not-installed') return "Codex isn't installed. Open Setup in the tray.";
  if (c === 'signed-out') return 'Sign in to Codex from Setup in the tray.';
  if (c === 'starting') return 'Starting Codex…';
  if (c === 'restarting') return 'Reconnecting to Codex…';
  if (c === 'error') return 'Codex hit a problem. The log has details.';
  if (status.stt === 'error' || status.tts === 'error') return 'My speech model failed. See the log.';
  if (status.stt !== 'ready') return `${HINTS.waking} ${status.sttPct || 0}%`;
  if (status.tts !== 'ready') return `${HINTS.waking} ${status.ttsPct || 0}%`;
  return '';
}
// A hint that clears on its own (warming up, connecting), shown without the red 'blocked' disc.
const waitingHint = h => h.startsWith(HINTS.waking) || /^(Starting|Reconnecting)\b/.test(h);

function micHint(errorName) {
  if (errorName === 'NotAllowedError') return 'Windows is blocking the mic (Privacy settings).';
  if (errorName === 'NotFoundError') return "I can't find a microphone.";
  return '';
}

// One-line reason for a failed turn.
function turnFailureHint(err) {
  const info = typeof err?.info === 'string' ? err.info : '';
  const msg = err?.message || '';
  if (err?.code === 'NOT_SIGNED_IN' || info === 'unauthorized') return "You're signed out of Codex. Open Setup.";
  if (info === 'usageLimitExceeded' || info === 'rateLimitExceeded' || /rate.?limit|usage limit/i.test(msg)) return 'Codex is rate limited. Try again later.';
  if (err?.code === 'TIMEOUT' || /timed out/i.test(msg)) return HINTS.tooLong;
  return 'Something went wrong. The log has details.';
}

// Plan usage from account/rateLimits/read, e.g. 'Plus plan: 12% of 5h, 40% of week'; '' when unknown.
function usageLine(r) {
  const rl = r?.rateLimitsByLimitId?.codex || r?.rateLimits;
  const win = w => {
    if (!w || typeof w.usedPercent !== 'number') return '';
    const m = w.windowDurationMins;
    const span = m === 10080 ? 'week' : m >= 1440 ? `${Math.round(m / 1440)}d` : m ? `${Math.round(m / 60)}h` : 'window';
    return `${w.usedPercent}% of ${span}`;
  };
  const parts = [win(rl?.primary), win(rl?.secondary)].filter(Boolean);
  if (!parts.length) return '';
  const plan = rl.planType && rl.planType !== 'unknown' ? `${rl.planType[0].toUpperCase()}${rl.planType.slice(1)} plan: ` : '';
  return plan + parts.join(', ');
}

// Panel placement next to the tray icon, kept inside the work area.
function panelBounds(tray, area, width, height) {
  const gap = 8;
  const hasTray = tray && tray.width > 0;
  let x = hasTray ? Math.round(tray.x + tray.width / 2 - width / 2) : area.x + area.width - width - gap;
  let y = !hasTray ? area.y + area.height - height - gap
    : tray.y > area.y + area.height / 2 ? tray.y - height - gap : tray.y + tray.height + gap;
  x = Math.max(area.x + gap, Math.min(area.x + area.width - width - gap, x));
  y = Math.max(area.y + gap, Math.min(area.y + area.height - height - gap, y));
  return { x, y, width, height };
}

// The tray menu's disabled header after 'Cursor Buddy · ': a word or two, sentence case.
function trayStatus(status, runningAgents = 0) {
  const c = status.codex;
  if (c === 'not-installed') return 'Codex not installed';
  if (c === 'signed-out') return 'Signed out';
  if (c === 'error') return 'Codex error';
  if (status.stt === 'error' || status.tts === 'error') return 'Speech model failed';
  if (c === 'starting') return 'Starting…';
  if (c === 'restarting') return 'Reconnecting…';
  if (status.stt !== 'ready' || status.tts !== 'ready') return 'Warming up…';
  if (runningAgents > 0) return `${runningAgents} agent${runningAgents === 1 ? '' : 's'} running`;
  return 'Ready';
}

// The system material behind the panel: mica on Windows 11 22H2 (build 22621) and later, never in --snapshot
// (capturePage only sees web contents, so snapshots show the solid fallback). Acrylic was tried first: on the
// frameless panel it drew nothing at all, not even the page (SPEC §9.4 as built).
function windowMaterial(platform, release, snapshot) {
  const build = Number(String(release || '').split('.')[2]) || 0;
  return platform === 'win32' && build >= 22621 && !snapshot ? 'mica' : 'none';
}

module.exports = { HINTS, waitingHint, hintFor, micHint, turnFailureHint, usageLine, panelBounds, trayStatus, windowMaterial };
