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

  const doneLabel = states => (states.every(s => s === 'done') ? 'Finish' : 'Skip for now');

  const api = { codexStep, modelsStep, createLevelGate, doneLabel };
  globalThis.OnboardingSteps = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
