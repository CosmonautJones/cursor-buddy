// Soft sound cues (SPEC §9.6), synthesized: sine partials with a 5 ms attack and an exponential release, peak
// <= 0.12, <= 250 ms, starting and ending at ~0 so they never click. Pure: imported by engine.js for its side
// effect (globalThis.buddyEarcons) and required by tests.
(function () {
  // name -> notes {at: s, f: Hz, d: s, a: relative amp, h: [[harmonic, amp]...]}
  const SOFT = [[2, 0.12], [3, 0.03]], MUTED = [[3, 0.11]];
  const EARCONS = {
    'listen-start': [{ at: 0, f: 659.3, d: 0.12, a: 1, h: SOFT }, { at: 0.075, f: 987.8, d: 0.15, a: 0.9, h: SOFT }], // E5 -> B5, rising
    'listen-end': [{ at: 0, f: 987.8, d: 0.12, a: 0.9, h: SOFT }, { at: 0.075, f: 659.3, d: 0.15, a: 1, h: SOFT }], // falling
    approval: [{ at: 0, f: 784.0, d: 0.13, a: 1, h: SOFT }, { at: 0.11, f: 1046.5, d: 0.13, a: 0.8, h: SOFT }], // G5, C6
    done: [{ at: 0, f: 523.3, d: 0.22, a: 1, h: SOFT }, { at: 0.04, f: 659.3, d: 0.2, a: 0.85, h: SOFT }], // C5 + E5, a major third
    error: [{ at: 0, f: 233.1, d: 0.05, a: 1, h: MUTED }, { at: 0.09, f: 207.7, d: 0.06, a: 1, h: MUTED }], // low double tick
  };
  const PEAK = 0.1, ATTACK = 0.005, TAPER = 0.004;

  function renderEarcon(name, sampleRate) {
    const notes = EARCONS[name];
    if (!notes) return new Float32Array(0);
    const len = Math.ceil(Math.max(...notes.map(n => n.at + n.d)) * sampleRate);
    const out = new Float32Array(len);
    for (const n of notes) {
      const start = Math.round(n.at * sampleRate), count = Math.round(n.d * sampleRate), tau = n.d / 6.5; // ~e^-6.5 at its end
      const parts = [[1, 1], ...n.h];
      for (let i = 0; i < count && start + i < len; i++) {
        const t = i / sampleRate;
        const env = Math.min(1, t / ATTACK) * Math.exp(-Math.max(0, t - ATTACK) / tau) * Math.min(1, (count - i) / (TAPER * sampleRate));
        let s = 0;
        for (const [k, a] of parts) s += a * Math.sin(2 * Math.PI * n.f * k * t);
        out[start + i] += n.a * env * s;
      }
    }
    let peak = 0;
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]));
    if (peak > 0) for (let i = 0; i < len; i++) out[i] *= PEAK / peak;
    return out;
  }

  const api = { renderEarcon, EARCON_NAMES: Object.keys(EARCONS) };
  globalThis.buddyEarcons = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
