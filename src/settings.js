// Persisted settings (settings.json) and conversation history (history.json).
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { writeJsonAtomic, readJson } = require('./jsonfile');

const DEFAULTS = {
  model: 'gpt-6-luna', fast: true, voice: 'af_heart', speed: 1.05, sttModel: 'onnx-community/whisper-small.en',
  hotkey: 'ctrl-alt', captions: true, alwaysShow: true, launchAtLogin: false, onboardingDone: false,
  // agentFolders: the folders the user allowed agents to work in; agentFolder: the one new tasks use (always in the list).
  // access starts at Ask once per task: a first run shows the plan before Buddy acts (existing choices are kept).
  agentFolder: '', agentFolders: [], agentNetwork: false, agentMaxRunning: 2, access: 'plan', mode: 'buddy', buddyStyle: 'cursor',
  // agentProvider: which CLI runs new agent tasks. 'codex' (ChatGPT) is the default; 'claude' (Claude Code) is opt-in.
  agentProvider: 'codex',
  // The 'local' provider's model server (src/local-model.js): this PC only unless localModelAllowLan is on. No key.
  localModelUrl: 'http://127.0.0.1:11434/v1', localModel: '', localModelAllowLan: false,
  vaultMemory: true, vaultPath: '',
  // Brains (SPEC §9.3): `model` above is the Talk model. '' = automatic (brains.pick checks the plan's model list).
  thinkModel: '', thinkDeeper: true, agentQuickModel: '', agentStandardModel: '', agentDeepModel: '',
  sounds: true, // soft earcons (SPEC §9.6); off in Focus mode
  learning: true, learnShots: true, // Buddy learns you (SPEC §11): capture and injection; self-check screenshots
  micKeep: 'always', // 'always' | '15m' | '2m'
};
const HOTKEYS = ['ctrl-alt', 'right-alt', 'ctrl-space'];
const MIC_KEEP = ['always', '15m', '2m'];
const PROVIDERS = ['codex', 'claude', 'local']; // src/agents.js BACKENDS
const ACCESS = ['look', 'ask', 'plan', 'auto'], MODES = ['buddy', 'learner', 'dev', 'focus'], STYLES = ['cursor', 'ascii'];
const BOOLS = ['fast', 'captions', 'alwaysShow', 'launchAtLogin', 'onboardingDone', 'agentNetwork', 'vaultMemory', 'thinkDeeper', 'sounds', 'learning', 'learnShots', 'localModelAllowLan'];
const BRAIN_MODELS = ['thinkModel', 'agentQuickModel', 'agentStandardModel', 'agentDeepModel'];
const MAX_AGENT_FOLDERS = 10;

// Strings only, trimmed, no duplicates (Windows paths compare case-insensitively), at most MAX_AGENT_FOLDERS.
// The active folder joins the list if missing (a v0.4 single-folder setting becomes a list of one).
// Shape only: whether a folder is allowed (blocklist, exists) is checked by agents.validateAgentFolder.
function folderList(list, active) {
  const out = [], seen = new Set(), key = v => v.replace(/[\\/]+$/, '').toLowerCase();
  for (const f of [...(Array.isArray(list) ? list : []), active]) {
    const v = typeof f === 'string' ? f.trim() : '';
    if (!v || seen.has(key(v))) continue;
    seen.add(key(v)); out.push(v);
  }
  const activeKey = typeof active === 'string' ? key(active.trim()) : '';
  while (out.length > MAX_AGENT_FOLDERS) out.splice(out.findIndex(f => key(f) !== activeKey), 1); // oldest go first
  return out;
}

function normalize(obj) {
  let src = obj && typeof obj === 'object' ? obj : {};
  // v0.3 -> v0.4: the 'actions' toggle became the access level and 'teachMode' the learner mode.
  if (src.actions === false && !('access' in src)) src = { ...src, access: 'look' };
  if (src.teachMode === true && !('mode' in src)) src = { ...src, mode: 'learner' };
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) if (k in src) out[k] = src[k];
  for (const k of BOOLS) out[k] = !!out[k];
  for (const k of ['model', 'voice', 'sttModel']) if (typeof out[k] !== 'string' || !out[k]) out[k] = DEFAULTS[k];
  const speed = Number(out.speed);
  out.speed = Number.isFinite(speed) ? Math.max(0.8, Math.min(1.4, speed)) : DEFAULTS.speed;
  if (!HOTKEYS.includes(out.hotkey)) out.hotkey = DEFAULTS.hotkey;
  if (typeof out.agentFolder !== 'string') out.agentFolder = '';
  out.agentFolder = out.agentFolder.trim();
  out.agentFolders = folderList(out.agentFolders, out.agentFolder);
  if (typeof out.vaultPath !== 'string') out.vaultPath = '';
  for (const k of BRAIN_MODELS) if (typeof out[k] !== 'string') out[k] = '';
  const running = Math.round(Number(out.agentMaxRunning));
  out.agentMaxRunning = Number.isFinite(running) ? Math.max(1, Math.min(3, running)) : DEFAULTS.agentMaxRunning;
  if (!ACCESS.includes(out.access)) out.access = DEFAULTS.access;
  if (!PROVIDERS.includes(out.agentProvider)) out.agentProvider = DEFAULTS.agentProvider;
  // Shape only; whether the address and name are allowed is local-model.localTarget's job, at offer and at start.
  out.localModelUrl = typeof out.localModelUrl === 'string' ? out.localModelUrl.trim().slice(0, 300) : DEFAULTS.localModelUrl;
  out.localModel = typeof out.localModel === 'string' ? out.localModel.trim().slice(0, 120) : '';
  if (!MODES.includes(out.mode)) out.mode = DEFAULTS.mode;
  if (!STYLES.includes(out.buddyStyle)) out.buddyStyle = DEFAULTS.buddyStyle;
  if (!('micKeep' in src) && src.micReady === false) out.micKeep = '2m';
  if (!MIC_KEEP.includes(out.micKeep)) out.micKeep = DEFAULTS.micKeep;
  return out;
}

// Saves are atomic with a last good copy, and a file that doesn't parse is set aside and recovered (src/jsonfile.js).
// A failed save is logged, never thrown: the app keeps running on what it has in memory.
const writeJson = (file, data, log) => { try { writeJsonAtomic(file, data); } catch (err) { log(`${path.basename(file)}: save failed: ${err.message}`); } };
const isObject = d => !!d && typeof d === 'object' && !Array.isArray(d);

// log: where save failures and recoveries are reported (main's log).
function createStore(dir, { log = () => {} } = {}) {
  const file = path.join(dir, 'settings.json');
  const store = new EventEmitter();
  // A settings file that is lost or corrupt with no good copy falls back to the safe DEFAULTS (no agent folders).
  let current = normalize(readJson(file, { log, valid: isObject }).data);
  writeJson(file, current, log); // fills in new keys on disk
  store.get = () => ({ ...current, agentFolders: [...current.agentFolders] });
  store.set = patch => {
    const next = normalize({ ...current, ...patch });
    const changed = Object.keys(next).filter(k => JSON.stringify(next[k]) !== JSON.stringify(current[k]));
    current = next;
    writeJson(file, current, log);
    if (changed.length) store.emit('change', changed, store.get());
    return store.get();
  };
  store.normalize = normalize;
  return store;
}

function createHistory(dir, max = Infinity, { log = () => {} } = {}) {
  const file = path.join(dir, 'history.json');
  let items = readJson(file, { log, valid: Array.isArray }).data || [];
  const save = () => writeJson(file, items, log);
  return {
    list: () => items.slice(),
    add: ({ user, assistant, at = new Date().toISOString(), ...extra }) => { items.push({ user, assistant, at, ...extra }); items = items.slice(-max); save(); },
    update: (id, patch) => { const item = items.find(h => h.id === id); if (!item) return; Object.assign(item, patch); save(); return item; },
    recent: (n = 30, maxChars = 32000, excludeId = null) => {
      const out = []; let remaining = maxChars;
      for (const h of items.filter(h => h.id !== excludeId && h.assistant).slice(-n).reverse()) {
        const user = h.user || '', assistant = h.assistant || '';
        if (user.length + assistant.length > remaining) {
          if (!out.length && remaining > 64) {
            const marker = '\n[Earlier text shortened for context]', request = user.slice(0, Math.min(user.length, Math.floor(remaining / 4)));
            out.unshift({ ...h, user: request, assistant: assistant.slice(0, remaining - request.length - marker.length) + marker });
          }
          break;
        }
        out.unshift(h); remaining -= user.length + assistant.length;
      }
      return out;
    },
    clear: () => { items = []; save(); },
  };
}

// --snapshot renders the panel with this synthetic conversation, never the real history.json (SPEC §9.2 item 8).
// The second request is an act loop, so its '(continuing)' step shows folded in Recent.
function snapshotHistory(now = Date.now()) {
  const at = minsAgo => new Date(now - minsAgo * 60_000).toISOString();
  return [
    { user: "what's this error about?", assistant: "It's a missing closing bracket on line 12. I circled it.", at: at(42) },
    { user: 'filter the list to open orders', assistant: 'Opening the status filter.', at: at(18) },
    { user: '(continuing) filter the list to open orders', assistant: "Done. The filter's on Open.", at: at(17) },
    { user: 'remind me to stretch in twenty minutes', assistant: "Okay, I'll remind you at the top of the hour.", at: at(3) },
  ];
}

module.exports = { createStore, createHistory, snapshotHistory, normalize, DEFAULTS, HOTKEYS, MAX_AGENT_FOLDERS, PROVIDERS };
