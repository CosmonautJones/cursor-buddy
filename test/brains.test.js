const test = require('node:test');
const assert = require('node:assert');
const { normCatalog, pick, routeTurn, taskTier, clampEffort } = require('../src/brains');

const ALL = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const entry = (id, { efforts = ALL, def = 'low', tier = true, isDefault = false, hidden = false, image = true } = {}) => ({
  id, model: id, hidden, isDefault, defaultReasoningEffort: def, inputModalities: image ? ['text', 'image'] : ['text'],
  supportedReasoningEfforts: efforts.map(e => ({ reasoningEffort: e, description: e })),
  serviceTiers: tier ? [{ id: 'priority', name: 'Fast', description: '2x speed' }] : [], defaultServiceTier: null,
});
// The plan measured on 2026-11-04 (SPEC §9.2).
const PLAN = [
  entry('gpt-6.1-sol', { isDefault: true }), entry('gpt-6-astra', { def: 'medium' }), entry('gpt-6.1-terra'), entry('gpt-6-sol', { def: 'medium' }),
  entry('gpt-6-luna', { efforts: ['low', 'medium', 'high', 'xhigh', 'max'], def: 'medium' }), entry('gpt-5.6-sol'), entry('gpt-5.6-luna'),
];
const cat = normCatalog(PLAN);

test('normCatalog keeps visible image models with efforts, default effort, tiers and the default flag', () => {
  const c = normCatalog([...PLAN, entry('hidden-one', { hidden: true }), entry('text-only', { image: false })]);
  assert.deepStrictEqual(c.map(m => m.id), PLAN.map(m => m.id));
  assert.deepStrictEqual(c[4], { id: 'gpt-6-luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium', tiers: ['priority'], isDefault: false });
  assert.strictEqual(c[0].isDefault, true);
  assert.deepStrictEqual(normCatalog(undefined), []);
  assert.deepStrictEqual(normCatalog([{ id: 'bare' }]), [{ id: 'bare', efforts: [], defaultEffort: null, tiers: [], isDefault: false }]);
});

test('pick: the role defaults on the full plan', () => {
  assert.deepStrictEqual(pick('talk', cat), { model: 'gpt-6-luna', effort: 'low', serviceTier: 'priority', fellBack: false });
  assert.deepStrictEqual(pick('think', cat), { model: 'gpt-6.1-sol', effort: 'medium', serviceTier: 'priority', fellBack: false });
  assert.deepStrictEqual(pick('quick', cat), { model: 'gpt-6-luna', effort: 'medium', serviceTier: null, fellBack: false });
  assert.deepStrictEqual(pick('standard', cat), { model: 'gpt-6.1-sol', effort: 'medium', serviceTier: null, fellBack: false });
  assert.deepStrictEqual(pick('deep', cat), { model: 'gpt-6-astra', effort: 'high', serviceTier: null, fellBack: false });
});

test("pick: the user's choice first, then preferences, then the plan default, then the first entry", () => {
  assert.strictEqual(pick('think', cat, { chosen: 'gpt-6-astra' }).model, 'gpt-6-astra');
  assert.strictEqual(pick('think', cat, { chosen: 'gpt-6-astra' }).fellBack, false);
  const missing = pick('think', cat, { chosen: 'gpt-9-nope' });
  assert.deepStrictEqual([missing.model, missing.fellBack], ['gpt-6.1-sol', true]);
  // A plan without luna, sol or astra.
  const small = normCatalog([entry('gpt-5.6-terra'), entry('gpt-5.6-mini', { isDefault: true })]);
  for (const role of ['talk', 'think', 'quick', 'standard', 'deep']) assert.deepStrictEqual([pick(role, small).model, pick(role, small).fellBack], ['gpt-5.6-mini', true], role);
  const noDefault = normCatalog([entry('x-1'), entry('x-2')]);
  assert.strictEqual(pick('deep', noDefault).model, 'x-1');
  // Older plan: the 5.6 family stands in.
  const old = normCatalog([entry('gpt-5.6-sol', { isDefault: true }), entry('gpt-5.6-luna')]);
  assert.strictEqual(pick('talk', old).model, 'gpt-5.6-luna');
  assert.strictEqual(pick('think', old).model, 'gpt-5.6-sol');
  assert.strictEqual(pick('deep', old).model, 'gpt-5.6-sol');
  assert.strictEqual(pick('deep', old).fellBack, true);
});

test('pick: effort clamps to what the model supports', () => {
  assert.strictEqual(pick('deep', cat, { chosen: 'gpt-6-luna' }).effort, 'high');
  const luna = cat.find(m => m.id === 'gpt-6-luna');
  assert.strictEqual(clampEffort('ultra', luna), 'max'); // Luna has no ultra
  assert.strictEqual(clampEffort('max', luna), 'max');
  const highOnly = normCatalog([entry('h', { efforts: ['high', 'max'], def: 'high' })]);
  assert.strictEqual(pick('talk', highOnly).effort, 'high'); // nothing at or below low: the model's default
  assert.strictEqual(pick('deep', highOnly).effort, 'high');
  const none = normCatalog([entry('n', { efforts: [], def: null })]);
  assert.strictEqual(pick('think', none).effort, 'medium');
});

test('pick: the priority tier only when the model lists it and fast applies', () => {
  assert.strictEqual(pick('talk', cat, { fast: false }).serviceTier, null);
  assert.strictEqual(pick('deep', cat, { fast: true }).serviceTier, null); // agents never get it
  const noTier = normCatalog([entry('gpt-6-luna', { tier: false })]);
  assert.strictEqual(pick('talk', noTier).serviceTier, null);
});

test('pick: an empty catalog or an unknown role gives null', () => {
  assert.strictEqual(pick('talk', []), null);
  assert.strictEqual(pick('talk', null), null);
  assert.strictEqual(pick('nope', cat), null);
});

test('routeTurn table', () => {
  const rows = [
    [{ mode: 'answer' }, 'talk'],
    [{ mode: 'answer', escalate: true }, 'think'],
    [{ mode: 'answer', escalate: true, deepOn: false }, 'talk'],
    [{ mode: 'teach-coach', escalate: true }, 'think'],
    [{ mode: 'teach-plan', escalate: true }, 'talk'],
    [{ mode: 'review', escalate: true }, 'talk'],
    [{ mode: 'act' }, 'talk'],
    [{ mode: 'act', escalate: true }, 'talk'],
    [{ mode: 'act', afterTrouble: true }, 'think'],
    [{ mode: 'act', afterTrouble: true, deepOn: false }, 'think'],
    [{ mode: 'answer', afterTrouble: true }, 'talk'],
  ];
  for (const [input, want] of rows) assert.strictEqual(routeTurn(input), want, JSON.stringify(input));
});

test('taskTier', () => {
  assert.strictEqual(taskTier('quick'), 'quick');
  assert.strictEqual(taskTier('DEEP'), 'deep');
  assert.strictEqual(taskTier(''), 'standard');
  assert.strictEqual(taskTier('ultra'), 'standard');
  assert.strictEqual(taskTier(undefined), 'standard');
});
