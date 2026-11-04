// Teach mode: spotting a lesson request, voice commands during a lesson, the lesson state machine and
// the cheap "did the screen change?" watcher. Pure, unit tested.

const clean = text => String(text || '').trim().replace(/[.!?]+$/, '').trim();

// "teach me how to X", "show me the best way to X", "walk me through X", "how do I X step by step" -> X.
const INTENTS = [
  /\bteach me (?:how )?to\s+(.+)/i,
  /\bshow me the best way to\s+(.+)/i,
  /\bwalk me through\s+(?:how to\s+)?(.+)/i,
  /\bhow (?:do|can|should) i\s+(.+?)[,\s]+step[- ]by[- ]step\b/i,
];
function teachIntent(text) {
  for (const re of INTENTS) {
    const m = re.exec(String(text || ''));
    const goal = m && clean(m[1].replace(/[,\s]+(?:step[- ]by[- ]step|please)$/i, ''));
    if (goal && goal.length >= 2) return goal;
  }
  return null;
}

// A how-to question, which starts a lesson when the Teach mode toggle is on.
const isHowTo = text => /\b(how (?:do|can|should|would) (?:i|you|we)|how to)\b/i.test(String(text || ''));

// What a short utterance during a lesson means. Only whole short phrases count ("done", "okay next",
// "go back please"); anything longer is a question about the current step. After Buddy offered to do
// the step (offered), a plain yes means doStep.
const FILLER = '(?:(?:ok|okay|alright|all right|so|um|uh|now|buddy|right|and|yeah|yes)\\s+)*';
const TAIL = '(?:\\s+(?:please|now|buddy|then|thanks|thank you))*';
const phrase = alts => new RegExp(`^${FILLER}(?:${alts})${TAIL}$`);
const COMMANDS = [
  ['stop', phrase("stop|stop teaching|stop teaching me|stop the lesson|exit|exit lesson|exit the lesson|end lesson|end the lesson|quit lesson|that's enough")],
  ['doStep', phrase('do it|you do it|do it for me|do this step|do this step for me|do this one|do this one for me|can you do (?:this|that|it)(?: step| one)?(?: for me)?|could you do (?:this|that|it)(?: step| one)?(?: for me)?|go ahead and do it')],
  ['skip', phrase('skip|skip it|skip this|skip this step|skip this one|skip that')],
  ['back', phrase('back|go back|go back one|back one|previous|previous step|the previous step|one step back|step back')],
  ['check', phrase("done|i'm done|im done|i am done|i did it|i've done it|ive done it|did it|finished|i'm finished|i finished|i have finished|next|next step|what's next|whats next|done that|all done|check|check it|got it")],
];
function teachCommand(text, { offered = false } = {}) {
  const t = String(text || '').toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return 'question';
  for (const [cmd, re] of COMMANDS) if (re.test(t)) return cmd;
  if (offered && /^(?:yes|yeah|yep|yup|sure|ok|okay|please|please do|go ahead|yes please)$/.test(t)) return 'doStep';
  return 'question';
}

// The lesson. off -> planning -> coaching(i) -> checking(i) -> coaching(i) | coaching(i+1) | done, and
// doing(i) while Buddy does step i through the act loop. dispatch(type, data) returns {state, effects}
// or null when the event doesn't apply. Effects tell main what to do next: askPlan, askCoach, askCheck,
// speakHint, offerDo (second fail in a row on a step), celebrate (pass on the last step), startAct.
const MAX_STEPS = 8;
function createLesson() {
  let state = 'off', goal = '', steps = [], step = 0, fails = 0, checks = 0, title = '';
  const reset = () => { goal = ''; steps = []; step = 0; fails = 0; checks = 0; title = ''; };
  const advance = () => { fails = 0; if (step >= steps.length - 1) { state = 'done'; return false; } step++; state = 'coaching'; return true; };
  const lesson = {
    get state() { return state; }, get goal() { return goal; }, get title() { return title; }, get steps() { return steps.slice(); },
    get step() { return step; }, get fails() { return fails; }, get checks() { return checks; },
    active: () => state !== 'off' && state !== 'done',
    dispatch(type, data = {}) {
      const effects = [];
      const ok = () => ({ state, effects });
      switch (type) {
        case 'start':
          if (!data.goal) return null;
          reset(); goal = data.goal; state = 'planning'; effects.push('askPlan'); return ok();
        case 'plan': {
          if (state !== 'planning') return null;
          const list = (data.steps || []).map(s => String(s).trim()).filter(Boolean).slice(0, MAX_STEPS);
          if (!list.length) return null;
          steps = list; title = data.title || goal; step = 0; state = 'coaching'; return ok();
        }
        case 'coached': return state === 'coaching' ? ok() : null;
        case 'check':
          if (state !== 'coaching') return null;
          state = 'checking'; checks++; effects.push('askCheck'); return ok();
        case 'verdict':
          if (state !== 'checking') return null;
          if (data.result === 'pass') { if (!advance()) effects.push('celebrate'); return ok(); }
          state = 'coaching';
          if (data.result === 'fail') { fails++; effects.push('speakHint'); if (fails === 2) effects.push('offerDo'); }
          return ok();
        case 'skip':
          if (state !== 'coaching' && state !== 'checking') return null;
          if (advance()) effects.push('askCoach');
          return ok();
        case 'back':
          if (state !== 'coaching' && state !== 'checking') return null;
          step = Math.max(0, step - 1); fails = 0; state = 'coaching'; effects.push('askCoach'); return ok();
        case 'stop':
          if (state === 'off') return null;
          reset(); state = 'off'; return ok();
        case 'doStep':
          if (state !== 'coaching' && state !== 'checking') return null;
          state = 'doing'; effects.push('startAct'); return ok();
        case 'actionDone':
          if (state !== 'doing') return null;
          state = 'checking'; checks++; effects.push('askCheck'); return ok();
        case 'actionCancelled':
          if (state !== 'doing') return null;
          state = 'coaching'; return ok();
        default: return null;
      }
    },
  };
  return lesson;
}

// Mean absolute difference (0-255) of two grayscale frames; frames of different sizes count as changed.
function frameDiff(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return 255;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

// BGRA bitmap (nativeImage.toBitmap() on Windows) -> grayscale Uint8Array.
function grayscale(bgra) {
  const out = new Uint8Array(bgra.length >> 2);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (bgra[i] * 29 + bgra[i + 1] * 150 + bgra[i + 2] * 77) >> 8;
  return out;
}

// Gentle auto-check: only while coaching and quiet, at least 15 s after the last check (or coaching), at
// most 30 per lesson, and only once the screen changed since then and has been still for 2 s.
const AUTO = { gapMs: 15_000, stillMs: 2000, maxChecks: 30 };
function shouldAutoCheck({ now, lastCheckAt = 0, changedAt = null, stillMs = 0, checks = 0, speaking = false, listening = false, state }) {
  return state === 'coaching' && !speaking && !listening && checks < AUTO.maxChecks && now - lastCheckAt >= AUTO.gapMs
    && changedAt != null && changedAt > lastCheckAt && stillMs >= AUTO.stillMs;
}

// The lesson part of a teach-* turn's user text: the goal, the plan with done steps ticked, the current step.
function lessonText({ goal, steps = [], step = 0 }) {
  const lines = [`Lesson goal: "${goal}"`];
  if (!steps.length) return [...lines, 'No plan yet.'].join('\n');
  lines.push('Plan:', ...steps.map((s, i) => `${i < step ? '✓' : i === step ? '→' : ' '} ${i + 1}. ${s}`));
  lines.push(`Current step: ${step + 1} of ${steps.length}: ${steps[step]}`);
  return lines.join('\n');
}

module.exports = { teachIntent, isHowTo, teachCommand, createLesson, frameDiff, grayscale, shouldAutoCheck, lessonText, MAX_STEPS, AUTO };
