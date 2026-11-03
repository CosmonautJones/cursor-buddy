// Pure status -> user-facing text. status = { codex, codexDetail, stt, tts, sttPct, ttsPct, device }
// codex: starting | ready | restarting | signed-out | not-installed | error
// stt/tts: loading | downloading | ready | error

// What the overlay says when the hotkey is pressed but a turn can't run; '' when ready.
function hintFor(status, _settings) {
  const c = status.codex;
  if (c === 'not-installed') return "Codex isn't installed: tray > Setup";
  if (c === 'signed-out') return 'sign in to Codex: tray > Setup';
  if (c === 'starting') return 'starting Codex…';
  if (c === 'restarting') return 'reconnecting to Codex…';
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

module.exports = { hintFor, micHint, turnFailureHint, usageLine, panelBounds };
