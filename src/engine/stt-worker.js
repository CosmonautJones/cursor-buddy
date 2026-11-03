// Local speech-to-text: Whisper via transformers.js on WebGPU (falls back to WASM).
import { pipeline, env } from '../../node_modules/@huggingface/transformers/dist/transformers.min.js';

env.allowLocalModels = false;
let asr = null;

async function load(model) {
  const hasGPU = !!navigator.gpu && !!(await navigator.gpu.requestAdapter().catch(() => null));
  const device = hasGPU ? 'webgpu' : 'wasm';
  const progress = p => { if (p.status === 'progress') postMessage({ type: 'progress', file: p.file, pct: p.progress }); };
  asr = await pipeline('automatic-speech-recognition', model, {
    device,
    dtype: hasGPU ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
    progress_callback: progress,
  });
  // Warm-up pass so the first real question doesn't pay shader compilation.
  await asr(new Float32Array(16000), { language: undefined });
  postMessage({ type: 'ready', device });
}

onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') await load(data.model);
    if (data.type === 'transcribe') {
      const t = performance.now();
      const out = await asr(data.audio);
      postMessage({ type: 'result', id: data.id, text: (out.text || '').trim(), ms: Math.round(performance.now() - t) });
    }
  } catch (err) {
    postMessage({ type: 'error', id: data.id, message: String(err?.message || err) });
  }
};
