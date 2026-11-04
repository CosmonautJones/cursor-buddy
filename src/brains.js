// Which model answers what (SPEC §9.3). Pure: data plus four functions, unit tested.
// talk answers every voice turn first; think gets the questions talk hands off with [DEEP] and the act step after
// a failed or re-planned one; quick/standard/deep are the agent tiers for `codex exec`. Every pick is checked
// against the plan's own model/list (normCatalog), so a plan that lists fewer models falls back gracefully.
const ROLES = {
  talk: { prefer: ['gpt-6-luna', 'gpt-5.6-luna'], effort: 'low', fast: true },
  think: { prefer: ['gpt-6.1-sol', 'gpt-6-sol', 'gpt-6.1-terra', 'gpt-5.6-sol'], effort: 'medium', fast: true },
  quick: { prefer: ['gpt-6-luna', 'gpt-5.6-luna'], effort: 'medium', fast: false },
  standard: { prefer: ['gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-sol'], effort: 'medium', fast: false },
  deep: { prefer: ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-sol'], effort: 'high', fast: false },
};
const TIERS = ['quick', 'standard', 'deep'];
const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

// model/list `data` -> [{id, efforts, defaultEffort, tiers, isDefault}]: visible, image-capable models only.
function normCatalog(data) {
  return (Array.isArray(data) ? data : []).filter(m => m && !m.hidden && (m.inputModalities || ['image']).includes('image') && (m.model || m.id)).map(m => ({
    id: m.model || m.id,
    efforts: (m.supportedReasoningEfforts || []).map(e => e?.reasoningEffort || e).filter(e => typeof e === 'string'),
    defaultEffort: m.defaultReasoningEffort || null,
    tiers: (m.serviceTiers || []).map(t => t?.id || t).filter(t => typeof t === 'string'),
    isDefault: !!m.isDefault,
  }));
}

// The wanted effort if the model has it, else the nearest one below it, else the model's default.
function clampEffort(want, model) {
  if (!model.efforts.length) return model.defaultEffort || want;
  for (let i = EFFORTS.indexOf(want); i >= 0; i--) if (model.efforts.includes(EFFORTS[i])) return EFFORTS[i];
  return model.defaultEffort || model.efforts[0];
}

// role's model from the catalog: the user's choice (chosen; '' = automatic), then the role's preferences, then the
// plan default, then the first entry. fast: the user's Fast setting (agents never use it). Null for an empty catalog.
function pick(role, catalog, { chosen = '', fast = true } = {}) {
  const r = ROLES[role];
  if (!r || !catalog?.length) return null;
  const want = chosen || r.prefer[0];
  const m = [chosen, ...r.prefer].filter(Boolean).map(id => catalog.find(c => c.id === id)).find(Boolean)
    || catalog.find(c => c.isDefault) || catalog[0];
  return { model: m.id, effort: clampEffort(r.effort, m), serviceTier: r.fast && fast && m.tiers.includes('priority') ? 'priority' : null, fellBack: m.id !== want };
}

// Which brain a turn goes to. escalate: talk answered [DEEP] (honored in answer and teach-coach only);
// afterTrouble: the act loop's last step failed or re-planned. deepOn: Think deeper is on and has its own model.
function routeTurn({ mode = 'answer', escalate = false, afterTrouble = false, deepOn = true } = {}) {
  if (mode === 'act' && afterTrouble) return 'think';
  if ((mode === 'answer' || mode === 'teach-coach') && escalate && deepOn) return 'think';
  return 'talk';
}

const taskTier = word => (TIERS.includes(String(word || '').toLowerCase()) ? String(word).toLowerCase() : 'standard');

module.exports = { ROLES, TIERS, normCatalog, clampEffort, pick, routeTurn, taskTier };
