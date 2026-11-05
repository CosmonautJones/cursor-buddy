// Insights (SPEC §8.6): pure aggregation of event-log events for the panel's charts and the weekly rollup
// line in the vault session summary. sampleEvents makes a deterministic synthetic set for tests, the
// snapshot and the check script.
const { localDate } = require('./events');

const DAY = 86_400_000;
const pct = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p / 100 * sorted.length) - 1))] : null;
const median = xs => pct(xs.slice().sort((a, b) => a - b), 50);
const ranked = counts => Object.entries(counts).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([name, count]) => ({ name, count }));
const firstAudio = evs => evs.filter(e => e.type === 'turn' && Number.isFinite(e.firstAudioMs)).map(e => e.firstAudioMs).sort((a, b) => a - b);

// Last 14 days of turns and latency, plus outcome counts over all the given events. rows: the learned store's
// rows, for the Learning card's counts and last self-check (SPEC §11.8).
function aggregate(events, now = Date.now(), rows = []) {
  const dates = Array.from({ length: 14 }, (_, i) => localDate(now - (13 - i) * DAY));
  const byDate = new Map(dates.map(d => [d, []]));
  for (const e of events) if (e.type === 'turn') byDate.get(localDate(Date.parse(e.t)))?.push(e);
  const days = dates.map(date => ({ date, turns: byDate.get(date).length }));
  const series = dates.map(date => { const xs = firstAudio(byDate.get(date)); return { date, p50: pct(xs, 50), p90: pct(xs, 90) }; });
  const all = firstAudio(events);
  const actions = { approved: 0, rejected: 0, auto: 0, blocked: 0, failed: 0 };
  const agents = { done: 0, failed: 0, cancelled: 0, medianMs: null };
  const lessons = { pass: 0, fail: 0, abandon: 0 };
  const cats = {}, feats = {}, durations = [];
  for (const e of events) {
    if (e.type === 'action' && e.outcome in actions) actions[e.outcome]++;
    if (e.type === 'agent' && e.phase === 'end') {
      const o = e.cancelled ? 'cancelled' : e.outcome === 'done' ? 'done' : 'failed';
      agents[o]++;
      if (o === 'done' && Number.isFinite(e.durationMs)) durations.push(e.durationMs);
    }
    if (e.type === 'teach' && e.result in lessons) lessons[e.result]++;
    if (e.type === 'turn' && e.category && (e.kind || 'answer') === 'answer') cats[e.category] = (cats[e.category] || 0) + 1;
    if (e.type === 'feature' && e.name) feats[e.name] = (feats[e.name] || 0) + 1;
  }
  agents.medianMs = median(durations);
  return {
    days, turns: events.filter(e => e.type === 'turn').length,
    latency: { p50: pct(all, 50), p90: pct(all, 90), series },
    actions, agents, lessons, categories: ranked(cats).slice(0, 6), features: ranked(feats), brains: brainStats(events),
    learning: learningStats(events, now, rows),
  };
}

// Learning (SPEC §11.8): corrections per 100 answer and act turns per week over the last 4 weeks (oldest first;
// rate null in a week with no turns), what is learned now, and the last self-check run (the lessons checked at
// the latest check time): {at, held, total} or null.
const LEARN_TURNS = new Set(['answer', 'act', 'act-plan']);
function learningStats(events, now, rows = []) {
  const weeks = Array.from({ length: 4 }, (_, i) => ({ week: localDate(now - (4 - i) * 7 * DAY), turns: 0, corrections: 0, rate: null }));
  for (const e of events) {
    const back = Math.floor((now - Date.parse(e.t)) / (7 * DAY)), w = weeks[3 - back];
    if (!w || back < 0) continue;
    if (e.type === 'turn' && LEARN_TURNS.has(e.kind || 'answer')) w.turns++;
    if (e.type === 'correction') w.corrections++;
  }
  for (const w of weeks) w.rate = w.turns ? Math.round(w.corrections / w.turns * 1000) / 10 : null;
  const counts = { lessons: 0, rules: 0, recipes: 0, trusted: 0, apps: 0 };
  for (const r of rows) {
    if (r.kind === 'lesson') counts.lessons++;
    if (r.kind === 'rule') counts.rules++;
    if (r.kind === 'recipe') { counts.recipes++; if (r.status === 'trusted') counts.trusted++; }
    if (r.kind === 'app') counts.apps++;
  }
  const checked = rows.filter(r => r.kind === 'lesson' && r.checked), at = Math.max(...checked.map(r => r.checked.at));
  const last = checked.filter(r => r.checked.at === at);
  return { weeks, counts, lastCheck: last.length ? { at, held: last.filter(r => r.checked.result !== 'fail').length, total: last.length } : null };
}

// Brains (SPEC §9.3): turns and first-audio p50 per answering model (an escalated turn counts for the thinker, at
// the time its own first audio played), the escalation rate of turns that could escalate, agent runs per tier.
function brainStats(events) {
  const per = {}, tiers = { quick: 0, standard: 0, deep: 0 };
  let answers = 0, escalated = 0;
  for (const e of events) {
    if (e.type === 'agent' && e.phase === 'start' && e.tier in tiers) tiers[e.tier]++;
    if (e.type !== 'turn' || !e.model) continue;
    const m = per[e.model] ||= { turns: 0, ms: [] };
    m.turns++;
    const ms = e.escalated ? e.deepFirstAudioMs : e.firstAudioMs;
    if (Number.isFinite(ms)) m.ms.push(ms);
    if ((e.kind || 'answer') === 'answer') { answers++; if (e.escalated) escalated++; }
  }
  const models = Object.entries(per).map(([name, m]) => ({ name, turns: m.turns, p50: median(m.ms) }))
    .sort((a, b) => b.turns - a.turns || (a.name < b.name ? -1 : 1));
  return { models, escalated, escalationRate: answers ? escalated / answers : null, tiers };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// One line for the vault session summary over the last 7 days; '' when there were no turns.
function weeklyRollup(events, now = Date.now()) {
  const week = events.filter(e => Date.parse(e.t) > now - 7 * DAY && Date.parse(e.t) <= now);
  const a = aggregate(week, now);
  if (!a.turns) return '';
  const parts = [plural(a.turns, 'turn')];
  if (a.latency.p50 != null) parts.push(`first audio p50 ${(a.latency.p50 / 1000).toFixed(1)} s`);
  const ac = a.actions, actionTotal = ac.approved + ac.auto + ac.rejected + ac.blocked;
  if (actionTotal) parts.push(`${plural(actionTotal, 'action')} (${['approved', 'auto', 'rejected', 'blocked', 'failed'].filter(k => ac[k]).map(k => `${ac[k]} ${k}`).join(', ')})`);
  const ag = a.agents, agentTotal = ag.done + ag.failed + ag.cancelled;
  if (agentTotal) parts.push(`${plural(agentTotal, 'agent task')} (${['done', 'failed', 'cancelled'].filter(k => ag[k]).map(k => `${ag[k]} ${k}`).join(', ')})`);
  const lessons = week.filter(e => e.type === 'feature' && e.name === 'lesson').length;
  if (lessons) parts.push(plural(lessons, 'lesson'));
  const [prev, cur] = learningStats(events, now).weeks.slice(-2);
  if (cur.corrections && cur.rate != null) parts.push(`corrections ${cur.rate.toFixed(1)}/100 turns${prev.rate != null && prev.rate !== cur.rate ? ` (${prev.rate > cur.rate ? '↓' : '↑'} from ${prev.rate.toFixed(1)})` : ''}`);
  return `This week: ${parts.join(', ')}.`;
}

// Deterministic synthetic events over `days` days ending at `now`: [{at, type, data}] to feed record().
function sampleEvents(now = Date.now(), days = 14) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = xs => xs[Math.floor(rnd() * xs.length)];
  const out = [];
  const cats = ['where-is', 'where-is', 'how-to', 'explain', 'explain', 'act', 'summarize', 'delegate', 'teach', 'chit-chat', 'reply', 'other'];
  for (let d = days - 1; d >= 0; d--) {
    const base = new Date(now - d * DAY); base.setHours(9, 0, 0, 0);
    const turns = d === 3 ? 0 : 3 + Math.floor(rnd() * 9);
    for (let i = 0; i < turns; i++) {
      const at = Math.min(now - 1000, base.getTime() + i * 1_800_000 + Math.floor(rnd() * 600_000));
      const tok = 900 + Math.floor(rnd() * 900);
      const turn = { transcriptMs: 300 + Math.floor(rnd() * 500), firstTokenMs: tok, firstAudioMs: tok + 500 + Math.floor(rnd() * (d < 5 ? 600 : 1400)), totalMs: tok + 1500, model: 'gpt-6-luna', mode: 'buddy', access: 'ask', points: Math.floor(rnd() * 2), marks: Math.floor(rnd() * 3), category: pick(cats), kind: 'answer', brain: 'talk', escalated: false };
      if (turn.category === 'explain' && i % 2 === 0) Object.assign(turn, { model: 'gpt-6.1-sol', brain: 'think', escalated: true, bridgeAudioMs: turn.firstAudioMs, deepFirstAudioMs: turn.firstAudioMs + 3000 + tok * 2, totalMs: turn.totalMs + 6000 });
      out.push({ at, type: 'turn', data: turn });
      if (rnd() < 0.35) out.push({ at: at + 4000, type: 'action', data: { kind: pick(['click', 'type', 'key', 'scroll']), outcome: pick(['approved', 'approved', 'approved', 'auto', 'rejected', 'blocked']), access: 'ask', risky: rnd() < 0.15 } });
      if (rnd() < 0.2) out.push({ at: at + 2000, type: 'feature', data: { name: pick(['ink', 'spotlight', 'sketch', 'ink', 'vault-remember']) } });
      // Corrections, fewer as the days go by (no rnd() here, so the rest of the sample stays as it was).
      if ((d * 7 + i) % (d > 20 ? 14 : d > 13 ? 20 : d > 6 ? 28 : 40) === 0) out.push({ at: at + 6000, type: 'correction', data: { signal: ['reject', 'phrase', 'reask', 'moved-on'][(d + i) % 4], app: 'winword', committed: (d + i) % 4 !== 2 } });
    }
    if (d % 4 === 1) {
      out.push({ at: base.getTime() + 3_600_000, type: 'feature', data: { name: 'agent' } });
      out.push({ at: base.getTime() + 3_610_000, type: 'agent', data: { phase: 'start', backend: 'codex', tier: d % 8 === 1 ? 'deep' : 'standard', model: d % 8 === 1 ? 'gpt-6-astra' : 'gpt-6.1-sol' } });
      out.push({ at: base.getTime() + 3_700_000, type: 'agent', data: { phase: 'end', outcome: d === 5 ? 'failed' : 'done', durationMs: 40_000 + Math.floor(rnd() * 200_000), filesChanged: Math.floor(rnd() * 6), cancelled: false, backend: 'codex' } });
    }
    if (d % 5 === 2) {
      out.push({ at: base.getTime() + 5_000_000, type: 'feature', data: { name: 'lesson' } });
      for (let s = 1; s <= 3; s++) out.push({ at: base.getTime() + 5_000_000 + s * 60_000, type: 'teach', data: { step: s, total: 3, result: s === 3 && d === 7 ? 'abandon' : rnd() < 0.8 ? 'pass' : 'fail' } });
    }
  }
  return out.map(e => ({ ...e, at: Math.min(e.at, now - 1000) })).sort((a, b) => a.at - b.at);
}

module.exports = { aggregate, weeklyRollup, sampleEvents, learningStats };
