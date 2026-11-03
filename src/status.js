// Pure status -> user-facing text. status = { codex, codexDetail, stt, tts, sttPct, ttsPct, device }
// codex: starting | ready | restarting | signed-out | not-installed | error
// stt/tts: loading | downloading | ready | error

// What the overlay says when the hotkey is pressed but a turn can't run; '' when ready.
function hintFor(status, _settings) {
  const c = status.codex;
  if (c === 'not-installed') return "Codex isn't installed: tray > Setup";
  if (c === 'signed-out') return 'sign in to Codex: tray > Setup';
  if (c === 'starting' || c === 'restarting') return 'reconnecting to Codex…';
  if (c === 'error') return 'Codex error: tray > Open log';
  if (status.stt === 'error' || status.tts === 'error') return 'speech model failed: tray > Open log';
  if (status.stt !== 'ready') return `warming up ears ${status.sttPct || 0}%`;
  if (status.tts !== 'ready') return `warming up voice ${status.ttsPct || 0}%`;
  return '';
}

function micHint(errorName) {
  if (errorName === 'NotAllowedError') return 'mic blocked: Windows Settings > Privacy > Microphone';
  if (errorName === 'NotFoundError') return 'no microphone found';
  return '';
}

// One-line reason for a failed turn.
function turnFailureHint(err) {
  const info = typeof err?.info === 'string' ? err.info : '';
  const msg = err?.message || '';
  if (err?.code === 'NOT_SIGNED_IN' || info === 'unauthorized') return 'signed out of Codex: tray > Setup';
  if (info === 'usageLimitExceeded' || info === 'rateLimitExceeded' || /rate.?limit|usage limit/i.test(msg)) return 'Codex is rate limited, try again later';
  if (err?.code === 'TIMEOUT' || /timed out/i.test(msg)) return 'Codex timed out, try again';
  return 'Codex error, see tray > Open log';
}

module.exports = { hintFor, micHint, turnFailureHint };
