// Computer use: key parsing, coordinate mapping, labels, spoken replies and the act loop. Pure, unit tested.
const { looksSecret } = require('./vault');

// Virtual-key codes for the names the prompt allows in [KEY:...].
const VK = {
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5B,
  enter: 0x0D, return: 0x0D, esc: 0x1B, escape: 0x1B, tab: 0x09, space: 0x20, backspace: 0x08, delete: 0x2E, del: 0x2E,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
};
for (let i = 1; i <= 12; i++) VK[`f${i}`] = 0x6F + i;
for (let c = 65; c <= 90; c++) VK[String.fromCharCode(c + 32)] = c;
for (let d = 0; d <= 9; d++) VK[String(d)] = 0x30 + d;
const NICE = { ctrl: 'Ctrl', control: 'Ctrl', alt: 'Alt', shift: 'Shift', win: 'Win', esc: 'Esc', escape: 'Esc', pageup: 'PageUp', pagedown: 'PageDown', del: 'Delete' };

// 'ctrl+shift+s' -> [0x11, 0x10, 0x53]; any unknown name (or more than 4 keys) -> null.
function parseKeys(text) {
  const names = String(text || '').toLowerCase().split('+').map(s => s.trim());
  if (!names.length || names.length > 4 || names.some(n => !(n in VK))) return null;
  return names.map(n => VK[n]);
}
const keysLabel = text => String(text).toLowerCase().split('+').map(s => s.trim())
  .map(n => NICE[n] || (n.length === 1 ? n.toUpperCase() : n[0].toUpperCase() + n.slice(1))).join('+');

const POINTED = new Set(['click', 'doubleclick', 'rightclick', 'scroll', 'drag']);

// Screenshot px -> overlay-local DIP (mapPoint without the clamp) -> absolute DIP -> physical px via
// Electron's screen.dipToScreenPoint. Drags also get `to`. Null for keyboard actions or off-image points.
function actionPoint(action, screens, dipToScreenPoint) {
  if (!POINTED.has(action.kind)) return null;
  const shot = screens[(action.screen || 1) - 1] || screens[0];
  if (!shot) return null;
  const b = shot.display.bounds;
  const map = (x, y) => {
    if (!(x >= 0 && y >= 0 && x <= shot.width && y <= shot.height)) return null;
    const local = { displayId: shot.display.id, x: x * b.width / shot.width, y: y * b.height / shot.height };
    const p = dipToScreenPoint({ x: Math.round(b.x + local.x), y: Math.round(b.y + local.y) });
    return { local, physical: { x: Math.round(p.x), y: Math.round(p.y) } };
  };
  if (action.kind !== 'drag') return map(action.x, action.y);
  const from = map(action.x1, action.y1), to = map(action.x2, action.y2);
  return from && to ? { ...from, to } : null;
}

const lineCount = text => (String(text || '') ? String(text).replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length : 0);

// What the ghost pill and the log say: 'click Save', "type 'hello'", 'press Ctrl+S', 'scroll down 3'.
function actionLabel(a) {
  const what = a.label || 'here';
  switch (a.kind) {
    case 'click': return `click ${what}`;
    case 'doubleclick': return `double-click ${what}`;
    case 'rightclick': return `right-click ${what}`;
    case 'type': return `type '${a.text.length > 40 ? `${a.text.slice(0, 40)}…` : a.text}'`;
    case 'key': return `press ${keysLabel(a.keys)}`;
    case 'scroll': return `scroll ${a.notches < 0 ? 'up' : 'down'} ${Math.abs(a.notches)}`;
    case 'drag': return a.label ? `drag ${a.label}` : 'drag';
    case 'paste': case 'copy': {
      const n = lineCount(a.text);
      return `${a.kind === 'paste' ? 'paste the draft' : 'copy the result'} (${n} line${n === 1 ? '' : 's'})`;
    }
    case 'task': {
      const where = a.folder ? ` · in ${a.folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop()}` : '';
      // The provider shows whenever it isn't the default ChatGPT one, so the approval says who runs it.
      const who = t => (t.provider === 'claude' ? ' · Claude Code' : t.provider === 'local' ? ` · local model${t.model ? ` ${t.model}` : ''}` : '');
      return a.batch ? `start ${a.batch.length} agents: ${a.batch.map(t => `${t.title}${who(t)}`).join(', ')}${where}` : `${{ followup: 'follow up agent', rerun: 'rerun agent' }[a.origin] || 'start agent'}: ${a.title}${a.tier === 'deep' ? ' · deep' : ''}${who(a)}${a.parentId && a.network ? ' · network on' : ''}${a.parentId && a.worktree?.branch ? ` · continues ${a.worktree.branch}` : ''}${where}`;
    }
    case 'plan': return `run plan: ${a.title || 'this task'} (${a.steps.length} step${a.steps.length === 1 ? '' : 's'})`;
    case 'level': return `switch to ${a.name}`;
    default: return a.kind;
  }
}

// What the action pill by the buddy says, the way a person would (SPEC §9.5): 'Send', "Type 'hello'",
// 'Press Ctrl+S', 'Scroll down'. The buddy's pointer and the target highlight already say "click", so a click
// is just its target. actionLabel stays the log/audit/risk wording.
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
function pillText(a) {
  const what = (a.label || '').trim();
  switch (a.kind) {
    case 'click': return what ? cap(what) : 'Click here';
    case 'doubleclick': return what ? `Open ${what}` : 'Double-click here';
    case 'rightclick': return what ? `Menu for ${what}` : 'Right-click here';
    case 'type': return `Type '${a.text.length > 40 ? `${a.text.slice(0, 40)}…` : a.text}'`;
    case 'key': return `Press ${keysLabel(a.keys)}`;
    case 'scroll': return `Scroll ${a.notches < 0 ? 'up' : 'down'}`;
    case 'drag': return what ? `Move ${what}` : 'Drag';
    default: return cap(actionLabel(a));
  }
}

// When an unasked action (Autopilot, an approved plan) fires (SPEC §9.6): as the phrase starts, but never before the
// buddy has settled on the target for a beat; with no voice (Focus mode) a short beat after it arrives.
// Times in ms; null while what it waits for has not happened yet.
const ARRIVE_BEAT_MS = 150, SILENT_BEAT_MS = 400;
// Hold introductory speech for task requests until we know whether the reply acts or needs clarification.
// This only controls narration; it never grants permission to execute an action.
function holdActionSpeech(text, mode, access) {
  if (!['auto', 'plan'].includes(access)) return false;
  if (mode === 'act') return true;
  if (mode !== 'answer') return false;
  const t = String(text || '').trim().toLowerCase().replace(/^(?:please\s+|(?:can|could|would|will) you\s+|i (?:need|want)(?: you)? to\s+)+/, '');
  return /^(?:type|paste|write|draft|create|make|open|close|click|fill|set|select|choose|scroll|drag|move|save|copy|rename|fix|run|do|put|enter|build|change|turn|go|find)\b/.test(t);
}
function fireAt({ speechStartedAt, arrivedAt, voice = true }) {
  if (arrivedAt == null) return null;
  if (!voice) return arrivedAt + SILENT_BEAT_MS;
  if (speechStartedAt == null) return null;
  return Math.max(speechStartedAt, arrivedAt + ARRIVE_BEAT_MS);
}

// A spoken answer to "shall I?". Approve only on a clear yes with no no-word or question anywhere; bare
// "ok/okay" counts only on its own or with a yes-word ("okay do it"). Mixed or long utterances are new requests.
const APPROVE = /\b(yes|yeah|yep|yup|do it|go ahead|go for it|sure|confirm|approve|please do)\b/;
const REJECT = /\b(no|nope|not|stop|cancel|don'?t|wait|hold on|abort|never mind)\b/;
const QUESTION = /\b(what|which|why|how|where|who|when)\b/;
function classifyReply(text) {
  const raw = String(text || '').toLowerCase().replace(/[’]/g, "'");
  const t = raw.replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 6) return 'other';
  if (/\?\s*$/.test(raw) || QUESTION.test(t)) return 'other';
  const rest = t.replace(/\b(ok|okay)\b/g, ' ').replace(/\b(don'?t|do not) do it\b/g, "don't").replace(/\s+/g, ' ').trim();
  const yes = APPROVE.test(rest) || (!rest && rest !== t), no = REJECT.test(t);
  if (yes && !no) return 'approve';
  if (no && !APPROVE.test(rest)) return 'reject';
  return 'other';
}

// The multi-step act loop. idle -> proposed -> awaiting -> executing -> settling -> observing ->
// proposed ... -> done | aborted | capped. dispatch() returns false for an event the state ignores.
// Approving a 'plan' action (Ask once per task) stores it as loop.plan instead of counting as a step;
// lastStep is the plan step ([STEP:k/n]) of the last executed action. 'level' (a switch to Autopilot) is not a step either.
// escalateNext: main sets it after a failed or re-planned step so the next MODE: act turn goes to the thinker; a new
// loop clears it.
const META = new Set(['plan', 'level']);
// An executed step as act.steps keeps it (SPEC §11.5): its label, result and kind; typed text only for a type step
// of at most 60 chars that doesn't look secret ('' otherwise), and a key step's keys. Never its coordinates.
function stepEntry(action, result) {
  const s = { label: action?.label || '', result, kind: action?.kind || '' };
  if (action?.kind === 'type') s.text = typeof action.text === 'string' && action.text.length <= 60 && !looksSecret(action.text) ? action.text : '';
  if (action?.kind === 'key') s.keys = String(action.keys || '');
  return s;
}
const TERMINAL = new Set(['idle', 'done', 'aborted', 'capped']);
const MOVES = {
  propose: ['idle', 'done', 'aborted', 'capped', 'observing'],
  spoken: ['proposed'], approve: ['awaiting'], reject: ['proposed', 'awaiting'],
  executed: ['executing'], settled: ['settling'], finish: ['observing'], noAction: ['observing'],
};
function createActLoop({ maxSteps = 10 } = {}) {
  let state = 'idle', action = null, goal = '', steps = [], plan = null, lastStep = 0;
  const loop = {
    get state() { return state; }, get action() { return action; }, get goal() { return goal; },
    get steps() { return steps.slice(); }, maxSteps, get plan() { return plan; }, get lastStep() { return lastStep; },
    active: () => !TERMINAL.has(state), escalateNext: false,
    dispatch(type, data = {}) {
      if (type === 'abort') { if (TERMINAL.has(state)) return false; state = 'aborted'; action = null; return true; }
      if (!MOVES[type]?.includes(state)) return false;
      switch (type) {
        case 'propose':
          if (state !== 'observing') { goal = data.goal || ''; steps = []; plan = null; lastStep = 0; loop.escalateNext = false; }
          action = data.action; state = 'proposed'; break;
        case 'spoken': state = 'awaiting'; break;
        case 'approve': state = 'executing'; break;
        case 'reject': state = 'aborted'; action = null; break;
        case 'executed':
          if (action?.kind === 'plan') { plan = { title: action.title, steps: action.steps.slice() }; lastStep = 0; }
          else if (!META.has(action?.kind)) {
            steps.push(stepEntry(action, data.result || 'done'));
            if (action?.step?.n) lastStep = action.step.n;
          }
          action = null; state = steps.length >= maxSteps ? 'capped' : 'settling'; break;
        case 'settled': state = 'observing'; break;
        case 'finish': case 'noAction': state = 'done'; break;
      }
      return true;
    },
  };
  return loop;
}

// The user text of a MODE: act turn: the goal, the approved plan (Ask once per task), what was done so far
// and where we are.
function actGoalText(goal, steps, maxSteps, plan = null) {
  return [
    `Goal (what the user asked): "${goal}"`,
    ...(plan ? [`Approved plan (the user approved all of it once): ${plan.title}`, ...plan.steps.map((s, i) => `${i + 1}/${plan.steps.length}. ${s}`)] : []),
    'Steps already done (each was executed):',
    ...(steps.length ? steps.map((s, i) => `${i + 1}. ${s.label}: ${s.result}`) : ['(none yet)']),
    `Next is step ${steps.length + 1} of ${maxSteps}. Look at the fresh screenshots: if the goal is reached (or cannot be reached), answer with [DONE:short summary]; otherwise exactly one action tag for the next step; no narration for automatic or approved-plan steps.`,
    ...(plan ? ['Put [STEP:k/n:title] for the plan step this action belongs to right before the action tag.'] : []),
  ].join('\n');
}

// The user text of a MODE: act-plan turn (Ask once per task): plan the task, don't act yet.
const planGoalText = goal => [
  `Goal (what the user asked): "${goal}"`,
  'Look at the screenshots and plan how to do it: one short sentence, then [PLAN:Goal|step one|step two|...] with 1 to 10 short imperative steps. No action tag yet: the user approves the plan first.',
].join('\n');

module.exports = { holdActionSpeech, parseKeys, keysLabel, actionPoint, actionLabel, pillText, fireAt, classifyReply, createActLoop, actGoalText, planGoalText, lineCount, VK };
