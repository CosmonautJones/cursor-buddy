const test = require('node:test');
const assert = require('node:assert');
const { aggregate, weeklyRollup, sampleEvents } = require('../src/insights');

const NOW = new Date(2026, 10, 4, 18, 0).getTime();
const DAY = 86_400_000;
const ev = (msAgo, type, data) => ({ t: new Date(NOW - msAgo).toISOString(), type, ...data });

const fixture = [
  ev(10 * DAY, 'turn', { firstAudioMs: 3000, category: 'explain', kind: 'answer' }), // outside the week
  ev(2 * DAY, 'turn', { firstAudioMs: 1000, category: 'where-is', kind: 'answer' }),
  ev(2 * DAY, 'turn', { firstAudioMs: 2000, category: 'where-is', kind: 'answer' }),
  ev(DAY, 'turn', { firstAudioMs: 1800, category: 'how-to', kind: 'answer' }),
  ev(3600_000, 'turn', { category: 'act', kind: 'act' }), // act-loop turns don't count as questions
  ev(DAY, 'action', { outcome: 'approved', kind: 'click' }),
  ev(DAY, 'action', { outcome: 'approved', kind: 'type' }),
  ev(DAY, 'action', { outcome: 'auto', kind: 'click' }),
  ev(DAY, 'action', { outcome: 'blocked', kind: 'type' }),
  ev(DAY, 'action', { outcome: 'proposed', kind: 'click' }),
  ev(DAY, 'agent', { phase: 'start' }),
  ev(DAY, 'agent', { phase: 'end', outcome: 'done', durationMs: 60_000 }),
  ev(DAY, 'agent', { phase: 'end', outcome: 'done', durationMs: 120_000 }),
  ev(DAY, 'agent', { phase: 'end', outcome: 'failed', durationMs: 5_000 }),
  ev(DAY, 'agent', { phase: 'end', outcome: 'cancelled', cancelled: true }),
  ev(DAY, 'teach', { step: 1, result: 'pass' }),
  ev(DAY, 'teach', { step: 2, result: 'fail' }),
  ev(DAY, 'teach', { step: 2, result: 'abandon' }),
  ev(DAY, 'feature', { name: 'lesson' }),
  ev(DAY, 'feature', { name: 'ink' }),
  ev(DAY, 'feature', { name: 'ink' }),
];

test('aggregate: days, latency, outcomes, categories, features', () => {
  const a = aggregate(fixture, NOW);
  assert.strictEqual(a.days.length, 14);
  assert.strictEqual(a.days.at(-1).turns, 1);
  assert.strictEqual(a.days.at(-2).turns, 1);
  assert.strictEqual(a.days.at(-3).turns, 2);
  assert.strictEqual(a.days.at(-11).turns, 1);
  assert.strictEqual(a.turns, 5);
  assert.deepStrictEqual([a.latency.p50, a.latency.p90], [1800, 3000]);
  assert.deepStrictEqual(a.latency.series.at(-3), { date: a.days.at(-3).date, p50: 1000, p90: 2000 });
  assert.deepStrictEqual(a.latency.series.at(-1).p50, null);
  assert.deepStrictEqual(a.actions, { approved: 2, rejected: 0, auto: 1, blocked: 1, failed: 0 });
  assert.deepStrictEqual(a.agents, { done: 2, failed: 1, cancelled: 1, medianMs: 60_000 });
  assert.deepStrictEqual(a.lessons, { pass: 1, fail: 1, abandon: 1 });
  assert.deepStrictEqual(a.categories, [{ name: 'where-is', count: 2 }, { name: 'explain', count: 1 }, { name: 'how-to', count: 1 }]);
  assert.deepStrictEqual(a.features, [{ name: 'ink', count: 2 }, { name: 'lesson', count: 1 }]);
});

test('aggregate of nothing is all zeros and nulls', () => {
  const a = aggregate([], NOW);
  assert.strictEqual(a.turns, 0);
  assert.ok(a.days.every(d => d.turns === 0));
  assert.deepStrictEqual([a.latency.p50, a.latency.p90], [null, null]);
  assert.deepStrictEqual(a.categories, []);
});

test('weeklyRollup: one line over the last 7 days', () => {
  assert.strictEqual(weeklyRollup(fixture, NOW), 'This week: 4 turns, first audio p50 1.8 s, 4 actions (2 approved, 1 auto, 1 blocked), 4 agent tasks (2 done, 1 failed, 1 cancelled), 1 lesson.');
  assert.strictEqual(weeklyRollup([], NOW), '');
  assert.strictEqual(weeklyRollup([ev(DAY, 'turn', {})], NOW), 'This week: 1 turn.');
});

test('sampleEvents is deterministic, in range and aggregates to something chartable', () => {
  const s = sampleEvents(NOW);
  assert.deepStrictEqual(s, sampleEvents(NOW));
  assert.ok(s.every(e => e.at <= NOW && e.at > NOW - 15 * DAY));
  const a = aggregate(s.map(e => ({ t: new Date(e.at).toISOString(), type: e.type, ...e.data })), NOW);
  assert.ok(a.turns > 40 && a.days.filter(d => d.turns).length >= 12);
  assert.ok(a.categories.length === 6 && a.features.length >= 3 && a.agents.done > 0 && a.lessons.pass > 0);
});

test('aggregate.brains: turns and first-audio p50 per model, escalation rate, agent runs per tier', () => {
  const at = new Date(2026, 10, 4, 12).getTime(), t = new Date(at).toISOString();
  const ev = [
    { t, type: 'turn', model: 'gpt-6-luna', kind: 'answer', firstAudioMs: 1000 },
    { t, type: 'turn', model: 'gpt-6-luna', kind: 'answer', firstAudioMs: 2000 },
    { t, type: 'turn', model: 'gpt-6-luna', kind: 'act', firstAudioMs: 3000 },
    { t, type: 'turn', model: 'gpt-6.1-sol', kind: 'answer', escalated: true, brain: 'think', firstAudioMs: 1500, bridgeAudioMs: 1500, deepFirstAudioMs: 7000 },
    { t, type: 'agent', phase: 'start', tier: 'deep', model: 'gpt-6-astra' },
    { t, type: 'agent', phase: 'start', tier: 'quick' },
    { t, type: 'agent', phase: 'end', outcome: 'done' },
  ];
  const b = aggregate(ev, at).brains;
  assert.deepStrictEqual(b.models, [{ name: 'gpt-6-luna', turns: 3, p50: 2000 }, { name: 'gpt-6.1-sol', turns: 1, p50: 7000 }]);
  assert.strictEqual(b.escalated, 1);
  assert.strictEqual(b.escalationRate, 1 / 3);
  assert.deepStrictEqual(b.tiers, { quick: 1, standard: 0, deep: 1 });
  assert.deepStrictEqual(aggregate([], at).brains, { models: [], escalated: 0, escalationRate: null, tiers: { quick: 0, standard: 0, deep: 0 } });
  const sample = aggregate(sampleEvents(at).map(e => ({ t: new Date(e.at).toISOString(), type: e.type, ...e.data })), at).brains;
  assert.ok(sample.models.some(m => m.name === 'gpt-6.1-sol') && sample.escalated > 0, 'the snapshot sample shows escalations');
});
