// Local open models (optional third agent provider): a model server on this PC that speaks the OpenAI Responses API,
// such as Ollama (http://127.0.0.1:11434/v1) or LM Studio (http://127.0.0.1:1234/v1). Codex CLI runs the task as
// usual, sandboxed to the folder, with its model calls sent to that server instead of ChatGPT (src/agents.js
// buildExecArgs `local`). No API key is ever sent or stored: these servers need none on this PC.
// Pure apart from probeLocalModel, which takes its fetch as an argument; all unit tested.

const DEFAULT_URL = 'http://127.0.0.1:11434/v1';

// The address must be this PC: localhost, 127.x.x.x or ::1. allowLan (Settings, off by default) also allows a
// private-network address (10.x, 172.16-31.x, 192.168.x, fd00::/8, or a *.local / *.lan name), for a model server on
// another machine at home. Never a public address: task text and file contents go to that server.
const LOOPBACK = h => h === 'localhost' || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h);
function privateHost(h) {
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (m) { const [a, b] = [Number(m[1]), Number(m[2])]; return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168); }
  return /^f[cd][0-9a-f]{2}:/i.test(h) || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(local|lan|home\.arpa)$/i.test(h);
}

// -> { url } (normalised: no trailing slash) or { error } in plain words.
function validateLocalEndpoint(raw, { allowLan = false } = {}) {
  const s = String(raw || '').trim();
  if (!s) return { error: 'no address set' };
  let u; try { u = new URL(s); } catch { return { error: 'not a valid address (example: http://127.0.0.1:11434/v1)' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'the address must start with http:// or https://' };
  if (u.username || u.password) return { error: 'the address may not contain a user name or password' };
  if (u.search || u.hash) return { error: 'the address may not contain ? or #' };
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!LOOPBACK(host) && !(allowLan && privateHost(host))) {
    return { error: allowLan ? 'only this PC or a private-network address is allowed' : 'only this PC is allowed (localhost or 127.0.0.1); turn on "Allow a model on my home network" to use another machine' };
  }
  return { url: `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}` };
}

// Model names as Ollama and LM Studio write them: qwen3-coder:30b, openai/gpt-oss-20b, llama3.1:8b-instruct-q4_K_M.
// -> null when fine, else a reason. They go into a codex -c value and -m, so quotes and spaces are refused.
function validateLocalModel(name) {
  const s = String(name || '').trim();
  if (!s) return 'no model chosen';
  if (s.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/.test(s)) return 'model names may only use letters, digits and . _ : / @ + -';
  return null;
}

// Settings -> what a local task needs ({ url, model }) or { error }. Checked when a task is offered and again when
// it starts, so a hand-edited settings.json can't point an agent at a public server.
function localTarget(s = {}) {
  const ep = validateLocalEndpoint(s.localModelUrl, { allowLan: !!s.localModelAllowLan });
  if (ep.error) return { error: `local model address: ${ep.error}` };
  const why = validateLocalModel(s.localModel);
  if (why) return { error: `local model: ${why}` };
  return { url: ep.url, model: String(s.localModel).trim() };
}

// Asks the server which models it has: GET <url>/models (OpenAI style, both Ollama and LM Studio answer it).
// -> { ok: true, models: [ids] } or { ok: false, error }. Only ever called with an address validateLocalEndpoint
// accepted. fetchFn: global fetch (tests pass a stub or a local server).
async function probeLocalModel(url, { fetchFn = globalThis.fetch, timeoutMs = 3000 } = {}) {
  try {
    const res = await fetchFn(`${url}/models`, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
    if (!res.ok) return { ok: false, error: `the server answered ${res.status}` };
    const body = await res.json().catch(() => null);
    const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [];
    const models = list.map(m => m?.id || m?.name || m?.model).filter(m => typeof m === 'string').slice(0, 50);
    return { ok: true, models };
  } catch (err) {
    const why = err?.name === 'TimeoutError' ? 'no answer within 3 seconds' : /ECONNREFUSED|fetch failed/i.test(`${err?.message} ${err?.cause?.code}`) ? 'nothing is listening there (is Ollama or LM Studio running?)' : String(err?.message || err);
    return { ok: false, error: why };
  }
}

module.exports = { DEFAULT_URL, validateLocalEndpoint, validateLocalModel, localTarget, probeLocalModel };
