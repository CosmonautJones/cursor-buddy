// First-run onboarding: live checklist for Codex, mic, speech models and a first turn.
const $ = id => document.getElementById(id);
const { codexStep, modelsStep, createLevelGate, doneButton, showRecheck } = OnboardingSteps;
const HOTKEYS = { 'ctrl-alt': 'Ctrl+Alt', 'right-alt': 'Right Alt', 'ctrl-space': 'Ctrl+Space' };
const states = { codex: 'working', mic: 'pending', models: 'working', try: 'pending' };
let status = {}, settings = {};

function setStep(name, state) {
  states[name] = state;
  $(`step-${name}`).querySelector('.glyph').className = `glyph ${state}`;
  const done = doneButton(Object.values(states));
  $('done').textContent = done.label;
  $('done').className = `btn large ${done.primary ? 'primary' : 'secondary'}`;
  $('meter').hidden = states.mic !== 'working'; // the live level only while the mic step listens
}

function renderStatus() {
  const c = status.codex;
  setStep('codex', codexStep(status));
  $('codex-detail').textContent =
    c === 'ready' ? `Signed in. Talking on ${PanelView.modelName(status.codexDetail)}.` :
    c === 'signed-out' ? 'Codex is installed. Sign in to start.' :
    status.codexInstall ? (status.codexInstall === 'unpacking' || status.codexInstall === 'done' ? 'Unpacking Codex…' : `Downloading Codex… ${status.codexInstall}`) :
    c === 'not-installed' ? (installError ? `The download failed: ${installError}` : 'I talk through OpenAI\'s Codex. Download it once (about 180 MB), then sign in.') :
    c === 'error' ? `Codex hit an error: ${status.codexDetail}` : 'Connecting to Codex…';
  $('login').hidden = c !== 'signed-out';
  $('recheck').hidden = !showRecheck(status);
  $('codex-install').hidden = c !== 'not-installed';

  setStep('models', modelsStep(status));
  for (const n of ['stt', 'tts']) {
    const pct = status[n] === 'ready' ? 100 : status[`${n}Pct`] || 0;
    $(`bar-${n}`).style.width = `${pct}%`;
    $(`track-${n}`).classList.toggle('ok', status[n] === 'ready');
    $(`pct-${n}`).textContent = status[n] === 'error' ? 'Failed' : `${pct}%`;
  }
  const modelsBad = OnboardingSteps.modelsProblem(status);
  $('models-detail').textContent = modelsBad || (status.stt === 'ready' && status.tts === 'ready' && status.device ? `Running on ${status.device === 'webgpu' ? 'the GPU' : status.device === 'wasm' ? 'the CPU' : status.device}.` : '');
  $('models-retry').hidden = !modelsBad;
  $('cpu-warn').hidden = status.device !== 'wasm';
}

function renderSettings() {
  const label = HOTKEYS[settings.hotkey] || 'Ctrl+Alt';
  $('hk-lead').textContent = label; $('hk-try').textContent = label;
}

// ---------- codex actions ----------
const busy = (btn, text, p) => { const old = btn.textContent; btn.disabled = true; btn.textContent = text; return p.finally(() => { btn.disabled = false; btn.textContent = old; }); };
$('login').onclick = () => busy($('login'), 'Waiting for sign-in…', buddy.invoke('codex:login'));
let installError = '';
$('install').onclick = () => { installError = ''; busy($('install'), 'Downloading…', buddy.invoke('codex:install').then(r => { installError = r?.error || ''; renderStatus(); })); };
$('models-retry').onclick = () => busy($('models-retry'), 'Loading…', buddy.invoke('engine:reload').then(s => { status = s; renderStatus(); }));
$('recheck').onclick = () => busy($('recheck'), 'Checking…', buddy.invoke('codex:recheck').then(s => { status = s; renderStatus(); }));

// ---------- microphone ----------
let micStream = null, micCtx = null, micRaf = 0;
function stopMic() {
  cancelAnimationFrame(micRaf);
  micStream?.getTracks().forEach(t => t.stop()); micStream = null;
  micCtx?.close().catch(() => {}); micCtx = null;
}
async function startMic() {
  stopMic();
  $('mic-start').hidden = true; $('mic-settings').hidden = true;
  setStep('mic', 'working');
  $('mic-detail').textContent = 'Say something so I can hear you.';
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    setStep('mic', 'problem');
    $('mic-detail').textContent = err.name === 'NotAllowedError' ? 'Windows is blocking the microphone.' : err.name === 'NotFoundError' ? 'No microphone found.' : `Microphone error: ${err.message}`;
    $('mic-settings').hidden = err.name !== 'NotAllowedError';
    $('mic-start').hidden = false; $('mic-start').textContent = 'Try again';
    return;
  }
  micCtx = new AudioContext();
  const analyser = micCtx.createAnalyser();
  analyser.fftSize = 1024;
  micCtx.createMediaStreamSource(micStream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize), gate = createLevelGate(0.02, 300);
  const g = $('meter').getContext('2d'), W = $('meter').width, H = $('meter').height;
  const css = getComputedStyle(document.documentElement), tok = n => css.getPropertyValue(n).trim();
  let shown = 0;
  const draw = () => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0; for (const v of buf) sum += v * v;
    const rms = Math.sqrt(sum / buf.length);
    shown += (Math.min(1, rms * 8) - shown) * 0.35; // eased, so the meter glides instead of flickering
    g.clearRect(0, 0, W, H);
    g.fillStyle = tok('--surface-3'); g.fillRect(0, 0, W, H);
    g.fillStyle = tok('--accent'); g.fillRect(0, 0, shown * W, H);
    if (gate.feed(rms, performance.now())) {
      setStep('mic', 'done'); $('mic-detail').textContent = 'Heard you.';
      return stopMic();
    }
    micRaf = requestAnimationFrame(draw);
  };
  draw();
}
$('mic-start').onclick = startMic;
$('mic-settings').onclick = () => buddy.invoke('open-mic-settings');
window.addEventListener('beforeunload', stopMic);

// ---------- try it ----------
buddy.on('first-turn', ({ text }) => {
  setStep('try', 'done');
  $('heard').hidden = false; $('heard').textContent = `“${text}”`;
});

// The window fits the checklist (a step's install or sign-in buttons make it taller), so the button sits under it.
new ResizeObserver(() => buddy.send('onboarding:height', Math.ceil(document.body.getBoundingClientRect().height))).observe(document.body);

$('done').onclick = () => { stopMic(); buddy.invoke('onboarding:done'); };
buddy.on('status', s => { status = s; renderStatus(); });
buddy.on('settings', s => { settings = s; renderSettings(); });
Promise.all([buddy.invoke('settings:get'), buddy.invoke('status:get')]).then(([s, st]) => {
  settings = s; status = st; renderSettings(); renderStatus();
});
startMic();
