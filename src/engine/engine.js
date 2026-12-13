// Hidden engine window: microphone, local STT/TTS workers and gapless audio playback.
import './earcons.js';
const buddy = window.buddy;
const log = (...a) => buddy.send('log', a.join(' '));

const stt = new Worker(new URL('./stt-worker.js', import.meta.url), { type: 'module' });
const tts = new Worker(new URL('./tts-worker.js', import.meta.url), { type: 'module' });
let settings = { voice: 'af_heart', speed: 1.05 };
const readiness = { stt: false, tts: false };

function workerStatus(name, w, model) {
  w.addEventListener('error', e => {
    log(`${name} worker crashed: ${e.message}`);
    if (!readiness[name]) buddy.send('engine-error', { name, message: `worker crashed: ${e.message}` });
  });
  w.postMessage({ type: 'load', model });
  log(`${name} loading ${model}`);
  const quarter = {}; // file -> last 25% step logged
  return new Promise(resolve => {
    w.addEventListener('message', ({ data }) => {
      if (data.type === 'progress') {
        buddy.send('engine-progress', { name, file: data.file, pct: data.pct });
        const q = Math.floor((data.pct || 0) / 25);
        if (q > (quarter[data.file] ?? -1)) { quarter[data.file] = q; log(`${name} download ${data.file} ${q * 25}%`); }
      }
      if (data.type === 'ready' && data.voices) buddy.send('engine-voices', data.voices);
      if (data.type === 'ready') { readiness[name] = true; log(`${name} ready on ${data.device}`); buddy.send('engine-ready', { name, device: data.device }); resolve(); }
      if (data.type === 'error' && !readiness[name]) { log(`${name} load error: ${data.message}`); buddy.send('engine-error', { name, message: data.message }); }
    });
  });
}

// ---------- microphone ----------
let ctx, stream, node, recording = false, chunks = [], closeTimer, levelAt = 0, micReady = null, keepMic = '2m', openedAt = 0, live = false;
const PREROLL = 16000 * 0.3; // 300 ms at 16 kHz
let preroll = [], prerollLen = 0;

// One open at a time: a second press while getUserMedia is pending waits for the same one.
function ensureMic() {
  clearTimeout(closeTimer);
  micReady ||= openMic().catch(err => { micReady = null; ctx?.close().catch(() => {}); ctx = null; throw err; }); // no context left open per failed press
  return micReady;
}

async function openMic() {
  ctx = new AudioContext({ sampleRate: 16000 });
  await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const src = ctx.createMediaStreamSource(stream);
  node = new AudioWorkletNode(ctx, 'recorder');
  openedAt = performance.now(); live = false;
  node.port.onmessage = ({ data }) => {
    // Live: the device has started sending real sound (past the first half second, which holds an opening transient).
    if (!live && performance.now() - openedAt > 500 && data.some(v => Math.abs(v) > 1e-5)) {
      live = true; log(`mic: live ${Math.round(performance.now() - openedAt)}ms after opening`);
      if (recording) buddy.send('mic-live', { live: true });
    }
    // Pre-roll: while the stream is open between presses, only the last PREROLL samples are held (in memory, dropped
    // continuously), so a word started just before the key goes down is not clipped. Nothing else is kept.
    if (!recording) { if (live) { preroll.push(data); prerollLen += data.length; while (prerollLen - preroll[0].length >= PREROLL) prerollLen -= preroll.shift().length; } return; }
    chunks.push(data);
    const now = performance.now();
    if (now - levelAt > 33) {
      levelAt = now;
      let sum = 0; for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      buddy.send('level', Math.min(1, Math.sqrt(sum / data.length) * 8));
    }
  };
  src.connect(node);
  // Unplugged or the default device changed: forget this stream, and open the new one now when the mic is kept ready.
  const mine = stream;
  stream.getAudioTracks()[0].onended = () => { if (stream !== mine) return; log('mic: device went away'); closeMic(); if (keepMic === 'always') ensureMic().catch(() => {}); };
}

function closeMic() { clearTimeout(closeTimer); stream?.getTracks().forEach(t => t.stop()); ctx?.close().catch(() => {}); stream = ctx = node = null; micReady = null; live = false; preroll = []; prerollLen = 0; }

function scheduleMicClose() {
  clearTimeout(closeTimer);
  if (keepMic === 'always') return;
  closeTimer = setTimeout(() => { log('mic: closed after idle'); closeMic(); }, keepMic === '15m' ? 15 * 60_000 : 120_000);
}
// Keep mic open (Settings): 'always' opens it at start and never closes it; '15m' and '2m' close it that long after
// the last press. Sound is only ever kept while the key is held.
function setKeepMic(v) {
  v = ['always', '15m', '2m'].includes(v) ? v : '2m';
  if (keepMic === v) return;
  keepMic = v;
  if (keepMic === 'always') ensureMic().then(() => log('mic: kept open'), err => log(`mic: could not open (${err.message})`));
  else if (stream && !recording) scheduleMicClose();
}

buddy.on('rec-start', async () => {
  chunks = preroll; preroll = []; prerollLen = 0; recording = true; // a press starts with the last 300 ms (empty when the mic was closed)
  try {
    await ensureMic(); if (ctx.state === 'suspended') await ctx.resume();
    if (recording && !live) { log('mic: cold, waiting for sound'); buddy.send('mic-live', { live: false }); } // main shows "Mic waking up…" until sound arrives
  }
  catch (err) { recording = false; buddy.send('transcript', { text: '', error: `Microphone unavailable: ${err.message}`, micError: err.name || 'Error' }); }
});

let sttId = 0;
const sttWaiters = new Map();
stt.addEventListener('message', ({ data }) => {
  if ((data.type === 'result' || data.type === 'error') && sttWaiters.has(data.id)) {
    sttWaiters.get(data.id)(data); sttWaiters.delete(data.id);
  }
});
// A crashed worker never answers: fail whatever is waiting instead of thinking forever.
stt.addEventListener('error', e => {
  for (const resolve of sttWaiters.values()) resolve({ type: 'error', text: '', message: `speech model crashed: ${e.message}` });
  sttWaiters.clear();
});
function transcribe(audio) {
  const id = ++sttId;
  return new Promise(resolve => { sttWaiters.set(id, resolve); stt.postMessage({ type: 'transcribe', id, audio }, [audio.buffer]); });
}

// turn: echoed back so main can drop a transcript that a newer press has overtaken.
buddy.on('rec-stop', async ({ cancel, turn } = {}) => {
  if (!recording) return;
  recording = false; scheduleMicClose();
  if (cancel) { chunks = []; return; }
  const len = chunks.reduce((n, c) => n + c.length, 0);
  if (len < 16000 * 0.3) { buddy.send('transcript', { text: '', turn }); return; }
  const audio = new Float32Array(len); let o = 0;
  for (const c of chunks) { audio.set(c, o); o += c.length; }
  chunks = [];
  // Flat zero is not a quiet room (a live mic has a noise floor): the device had not started sending yet. The first
  // half second is left out, since opening the stream leaves a decaying filter transient there.
  let peak = 0; for (let i = len > 12000 ? 8000 : 0; i < len; i++) peak = Math.max(peak, Math.abs(audio[i]));
  if (peak < 1e-4) { log(`mic: ${(len / 16000).toFixed(1)}s recorded, all silence (the device was not sending yet)`); buddy.send('transcript', { text: '', silent: true, turn }); return; }
  if (!readiness.stt) { buddy.send('transcript', { text: '', error: 'Speech model is still loading.', turn }); return; }
  const r = await transcribe(audio);
  buddy.send('transcript', { text: cleanTranscript(r.text || ''), ms: r.ms, error: r.message, turn });
});

// Whisper hallucinates these on silence.
function cleanTranscript(t) {
  const s = t.replace(/\[[^\]]*\]|\([^)]*\)/g, '').trim();
  return /^(you|thank you\.?|thanks for watching!?|\.)$/i.test(s) ? '' : s;
}

// ---------- speech output ----------
// Speech goes through one master gain, so barge-in is a fade, not a cut (SPEC §9.6): a raw press ducks it to 0.2,
// a confirmed press fades it out over 80 ms and then stops it, a press too short to count brings it back.
const out = new AudioContext();
const master = out.createGain(); master.connect(out.destination);
const DUCK = 0.2, DUCK_S = 0.06, FADE_S = 0.08, UNDUCK_S = 0.12;
let gen = 0, queue = [], nextStart = 0, synthBusy = false, sources = new Set(), turnEnded = false, endTurn = 0, segId = 0, playing = 0, fadeUntil = 0;

function rampTo(value, seconds) {
  const t = out.currentTime, p = master.gain;
  p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(value, t + seconds);
}

buddy.on('speak', item => {
  queue.push({ ...item, id: ++segId, pcm: null, gen });
  pump();
});
buddy.on('speak-end', ({ turn } = {}) => { turnEnded = true; endTurn = turn; maybeDone(); });
buddy.on('duck', () => { if (sources.size) rampTo(DUCK, DUCK_S); });
buddy.on('unduck', () => rampTo(1, UNDUCK_S));
buddy.on('stop-speech', () => {
  gen++; queue = []; turnEnded = false; playing = 0; nextStart = 0;
  const old = [...sources]; sources.clear();
  if (!old.length) { rampTo(1, 0.005); return; }
  const t0 = performance.now();
  rampTo(0, FADE_S); fadeUntil = out.currentTime + FADE_S + 0.01; // new speech waits for the fade
  setTimeout(() => {
    for (const s of old) { try { s.stop(); } catch {} }
    master.gain.cancelScheduledValues(out.currentTime); master.gain.setValueAtTime(1, out.currentTime);
    log(`speech faded out in ${Math.round(performance.now() - t0)}ms`);
  }, FADE_S * 1000);
});

// Earcons: their own quiet gain, never ducked; rendered once per name at the output rate.
const earconGain = out.createGain(); earconGain.gain.value = 0.08; earconGain.connect(out.destination);
const earcons = new Map();
buddy.on('earcon', name => {
  if (!earcons.has(name)) {
    const pcm = globalThis.buddyEarcons.renderEarcon(name, out.sampleRate);
    if (!pcm.length) return;
    const b = out.createBuffer(1, pcm.length, out.sampleRate); b.copyToChannel(pcm, 0); earcons.set(name, b);
  }
  const src = out.createBufferSource(); src.buffer = earcons.get(name); src.connect(earconGain); src.start();
});
buddy.on('settings', s => { settings = { ...settings, ...s }; if ('micKeep' in s) setKeepMic(s.micKeep); });

tts.addEventListener('message', ({ data }) => {
  if ((data.type !== 'audio' && data.type !== 'error') || data.id < 0) return; // negative ids: selftest / preview
  synthBusy = false;
  const item = queue.find(q => q.id === data.id);
  if (data.gen !== gen || !item) { pump(); return; }
  if (data.type === 'error') { log(`tts error: ${data.message}`); item.pcm = new Float32Array(0); item.rate = 24000; }
  else { item.pcm = data.pcm; item.rate = data.rate; }
  schedule();
  pump();
});

function pump() {
  if (synthBusy || !readiness.tts) return;
  const next = queue.find(q => q.pcm === null && !q.sent);
  if (!next) return;
  if (!next.text) { next.pcm = new Float32Array(0); next.rate = 24000; schedule(); return pump(); }
  if (settings.mute) { // Focus mode: no voice, but the segment still "plays" for about as long as saying it would take
    next.pcm = new Float32Array(0); next.rate = 24000; next.silentMs = Math.max(800, Math.min(6000, next.text.length * 55));
    schedule(); return pump();
  }
  next.sent = true; synthBusy = true;
  tts.postMessage({ type: 'speak', id: next.id, gen, text: next.text, voice: settings.voice, speed: settings.speed });
}

// Play ready items strictly in order, back to back.
function schedule() {
  while (queue.length && queue[0].pcm) {
    const item = queue.shift();
    const startAt = Math.max(out.currentTime + 0.02, nextStart, fadeUntil);
    const myGen = gen;
    const fireStart = (ms = 0) => { if (myGen === gen) buddy.send('seg-start', { point: item.point, marks: item.marks, action: item.action, text: item.text, turn: item.turn, brain: item.brain, audio: item.pcm.length > 0, ms }); }; // ms: the segment's audio length (staged marks)
    if (!item.pcm.length) { // tags only, a failed synth or muted: still counts until its marks fire (and its silence ends)
      playing++;
      const silent = (item.silentMs || 0) / 1000;
      if (silent) nextStart = startAt + silent;
      setTimeout(fireStart, Math.max(0, (startAt - out.currentTime) * 1000));
      setTimeout(() => { if (myGen !== gen) return; playing--; maybeDone(); }, Math.max(0, (startAt + silent - out.currentTime) * 1000));
      continue;
    }
    const buf = out.createBuffer(1, item.pcm.length, item.rate);
    buf.copyToChannel(item.pcm, 0);
    const src = out.createBufferSource();
    src.buffer = buf; src.connect(master);
    src.start(startAt);
    nextStart = startAt + buf.duration;
    sources.add(src); playing++;
    const ms = Math.round(buf.duration * 1000);
    setTimeout(() => fireStart(ms), Math.max(0, (startAt - out.currentTime) * 1000));
    src.onended = () => { sources.delete(src); if (myGen !== gen) return; playing--; maybeDone(); };
  }
}

function maybeDone() {
  if (turnEnded && playing === 0 && queue.length === 0) { turnEnded = false; buddy.send('speech-done', { turn: endTurn }); }
}

// One-off synthesis outside the turn queue (selftest, voice preview).
let oneOffId = 0;
function synthOnce(text, opts) {
  const id = --oneOffId;
  return new Promise(resolve => {
    const h = ({ data }) => { if (data.id === id) { tts.removeEventListener('message', h); resolve(data); } };
    tts.addEventListener('message', h);
    tts.postMessage({ type: 'speak', id, gen: -1, text, ...opts });
  });
}

// Panel "Preview": speak with the current voice and speed, outside the turn queue.
buddy.on('preview', async ({ text }) => {
  if (!readiness.tts) return buddy.send('preview-done', { error: 'voice not ready' });
  const t0 = performance.now();
  const audio = await synthOnce(text, { voice: settings.voice, speed: settings.speed });
  const ms = Math.round(performance.now() - t0);
  if (audio.type === 'error') { log(`voice preview failed: ${audio.message}`); return buddy.send('preview-done', { error: audio.message }); }
  log(`voice preview ${ms}ms (${settings.voice} x${settings.speed})`);
  const buf = out.createBuffer(1, audio.pcm.length, audio.rate);
  buf.copyToChannel(audio.pcm, 0);
  const src = out.createBufferSource();
  src.buffer = buf; src.connect(master);
  sources.add(src); src.onended = () => sources.delete(src);
  src.start();
  buddy.send('preview-done', { ms, seconds: +buf.duration.toFixed(2) });
});

// ---------- self test (no mic, no speakers needed) ----------
buddy.on('selftest', async () => {
  const phrase = 'Hey buddy, where is the save button on this screen?';
  const t0 = performance.now();
  const audio = await synthOnce(phrase, { voice: settings.voice });
  const ttsMs = Math.round(performance.now() - t0);
  // Resample 24k -> 16k for Whisper.
  const ratio = audio.rate / 16000, n = Math.floor(audio.pcm.length / ratio), pcm16 = new Float32Array(n);
  for (let i = 0; i < n; i++) pcm16[i] = audio.pcm[Math.floor(i * ratio)];
  const r = await transcribe(pcm16);
  buddy.send('selftest-result', { phrase, ttsMs, audioSeconds: +(audio.pcm.length / audio.rate).toFixed(2), sttMs: r.ms, transcript: r.text });
});

(async () => {
  settings = { ...settings, ...(await new Promise(r => { buddy.on('init', r); buddy.send('engine-hello'); })) };
  setKeepMic(settings.micKeep);
  await Promise.all([
    workerStatus('stt', stt, settings.sttModel || 'onnx-community/whisper-small.en'),
    workerStatus('tts', tts, 'onnx-community/Kokoro-82M-v1.0-ONNX'),
  ]);
  pump();
})();
