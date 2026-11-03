// Local text-to-speech: Kokoro-82M via kokoro-js on WebGPU (falls back to WASM).
import { KokoroTTS } from '../../node_modules/kokoro-js/dist/kokoro.web.js';

let tts = null;

async function load(model) {
  const hasGPU = !!navigator.gpu && !!(await navigator.gpu.requestAdapter().catch(() => null));
  const device = hasGPU ? 'webgpu' : 'wasm';
  tts = await KokoroTTS.from_pretrained(model, {
    dtype: hasGPU ? 'fp32' : 'q8',
    device,
    progress_callback: p => { if (p.status === 'progress') postMessage({ type: 'progress', file: p.file, pct: p.progress }); },
  });
  await tts.generate('Hi.', { voice: 'af_heart' }); // warm-up
  postMessage({ type: 'ready', device, voices: Object.keys(tts.voices || {}) });
}

onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') await load(data.model);
    if (data.type === 'speak') {
      const t = performance.now();
      const audio = await tts.generate(data.text, { voice: data.voice || 'af_heart', speed: data.speed || 1.05 });
      const pcm = audio.audio;
      postMessage({ type: 'audio', id: data.id, gen: data.gen, pcm, rate: audio.sampling_rate, ms: Math.round(performance.now() - t) }, [pcm.buffer]);
    }
  } catch (err) {
    postMessage({ type: 'error', id: data.id, gen: data.gen, message: String(err?.message || err) });
  }
};
