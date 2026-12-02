// Pure onboarding step logic (no DOM). Loaded by onboarding.html and by node tests.
// Step states: pending | working | done | problem
(function () {
  function codexStep(status) {
    const c = status.codex;
    if (c === 'ready') return 'done';
    if (c === 'signed-out' || c === 'not-installed' || c === 'error') return 'problem';
    return 'working';
  }

  function modelsStep(status) {
    if (status.stt === 'error' || status.tts === 'error') return 'problem';
    if (status.stt === 'ready' && status.tts === 'ready') return 'done';
    return 'working';
  }

  // Why the speech models failed, in plain words ('' while nothing failed). A download that never reached the
  // network (offline, a proxy) says so; anything else shows its message.
  function modelsProblem(status) {
    const msg = [status.stt === 'error' && status.sttError, status.tts === 'error' && status.ttsError].find(Boolean) || '';
    if (status.stt !== 'error' && status.tts !== 'error') return '';
    if (!msg || /fetch|network|internet|ERR_|ENOTFOUND|ECONN|timed? ?out/i.test(msg)) return "I couldn't download them. Check your internet connection, then try again.";
    return `They didn't load: ${msg}. Try again, or open the log from Settings.`;
  }

  // True once rms has stayed at or above threshold for holdMs without dropping below.
  function createLevelGate(threshold = 0.02, holdMs = 300) {
    let since = null;
    return {
      feed(rms, now) {
        if (rms < threshold) { since = null; return false; }
        if (since == null) since = now;
        return now - since >= holdMs;
      },
    };
  }

  // The one bottom button: primary 'Done' once every step is done, else a quiet 'Skip for now'.
  const doneButton = states => (states.every(s => s === 'done') ? { label: 'Done', primary: true } : { label: 'Skip for now', primary: false });

  // Recheck only helps when the Codex step failed or is signed out, never under a step that is fine or busy.
  const showRecheck = status => codexStep(status) === 'problem';

  const api = { codexStep, modelsStep, modelsProblem, createLevelGate, doneButton, showRecheck };
  globalThis.OnboardingSteps = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
