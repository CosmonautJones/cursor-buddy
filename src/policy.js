// Access levels and the guardrails that hold in every level: which proposed actions are risky, what to do
// with an action at a level, spoken level switches and credential-looking text. Pure, unit tested.

const LEVELS = ['look', 'ask', 'plan', 'auto'];
const LEVEL_NAMES = { look: 'Look only', ask: 'Ask every action', plan: 'Ask once per task', auto: 'Autopilot' };

// On-screen actions are judged by what the step itself does, not by the words of the goal: the click on Send
// asks, the clicks and typing that lead up to it don't. A label is risky when it names a consequence that is hard
// to take back (sending, deleting, paying, installing, security changes, discarding work). Opening an Account or
// Security page, clicking Reply or closing a saved tab is navigation and runs.
const CONSEQUENCE = new RegExp(`\\b(${[
  'send', 'sends', 'sending', 'post', 'posting', 'submit\\w*', 'publish\\w*', 'reply all', 'delet\\w*', 'remove', 'removing', 'trash\\w*',
  'eras\\w*', 'empty (?:trash|recycle bin|bin)','buy\\w*', 'purchas\\w*', 'pay', 'paying', 'pay now', 'checkout', 'check out', 'place order', 'order now', 'confirm order',
  'subscrib\\w*', 'unsubscrib\\w*', 'transfer\\w*', 'install\\w*', 'uninstall\\w*', 'run as administrator', 'factory reset', 'reset (?:this )?pc',
  '(?:change|reset|update|save) (?:password|pin)', 'grant', 'allow access', 'revoke', 'disable (?:security|firewall|antivirus|defender)',
  'sign out', 'signing out', 'log out', 'logging out', 'discard\\w*', "don'?t save", 'do not save', 'format (?:disk|drive)', 'overwrite', 'replace all', 'merge',
].join('|')})\\b`, 'i');
// Typed text is reversible unless it is a command that does damage once Enter is pressed.
const DANGEROUS_COMMAND = /\b(rm\s+-\w*[rf]|rmdir\s+\/s|rd\s+\/s|del\s+\/[sfq]|remove-item\b.*-recurse|format\s+[a-z]:|git\s+(?:push|reset\s+--hard|clean\s+-\w*f)|shutdown\b|restart-computer|stop-computer|reg\s+delete|drop\s+(?:table|database)|truncate\s+table|mkfs|dd\s+if=|chmod\s+-R|icacls\b.*\/grant|set-executionpolicy|npm\s+publish|curl\b[^|]*\|\s*(?:ba)?sh|iwr\b[^|]*\|\s*iex|invoke-expression)/i;
// Agent tasks run unattended with write access, so their title and instructions keep the broad word list.
const RISKY_WORDS = new RegExp(`\\b(${[
  'send', 'sends', 'sent', 'sending', 'post', 'posts', 'posted', 'posting', 'submit\\w*', 'reply', 'replies', 'replied', 'replying',
  'publish\\w*', 'delet\\w*', 'remov\\w*', 'trash\\w*', 'eras\\w*', 'buy\\w*', 'bought', 'purchas\\w*', 'pay', 'pays', 'paid', 'paying',
  'payments?', 'push', 'pushes', 'pushed', 'pushing', 'checkout', 'check out', 'order', 'ordering', 'subscrib\\w*', 'transfer\\w*', 'install\\w*', 'uninstall\\w*', 'admin\\w*',
  'password\\w*', 'security', 'accounts?', 'permissions?', 'sign out', 'signing out', 'log out', 'logging out', 'discard\\w*',
  "don'?t save", 'do not save', 'close', 'closing',
].join('|')})\\b`, 'i');
// Key combos that close, send or destroy. Plain Enter only counts when the goal is about sending.
const RISKY_KEYS = new Set(['alt+f4', 'ctrl+w', 'ctrl+q', 'shift+delete', 'ctrl+enter']);
const SEND_GOAL = /\b(send|submit|post|reply|respond|message|email|text|comment|tweet|dm)\b/i;
const normKeys = keys => String(keys || '').toLowerCase().replace(/\s+/g, '')
  .split('+').map(k => ({ control: 'ctrl', del: 'delete', return: 'enter' }[k] || k)).join('+');

// {risky, why}: the model's own flag ([CLICK!:...]) or a local second opinion. Either one suffices.
// Writing the clipboard ('copy') is never risky. Pasted reply words alone are not risky; model flags and
// dangerous commands are checked too (a terminal can interpret pasted line breaks).
function riskOf(action, goal = '') {
  if (!action || action.kind === 'copy') return { risky: false, why: '' };
  if (action.risky) return { risky: true, why: action.kind === 'task' && action.why ? action.why : 'flagged by the model' };
  if (action.kind === 'paste') return DANGEROUS_COMMAND.test(action.text || '')
    ? { risky: true, why: 'pasted text contains a dangerous command' } : { risky: false, why: '' };
  if (action.kind === 'key') {
    const keys = normKeys(action.keys);
    if (RISKY_KEYS.has(keys)) return { risky: true, why: `key ${keys}` };
    if (keys === 'enter' && SEND_GOAL.test(goal)) return { risky: true, why: 'enter while sending' };
  }
  const where = action.kind === 'task'
    ? [['title', action.title, RISKY_WORDS], ['instructions', action.instructions, RISKY_WORDS]]
    : [['label', action.label, CONSEQUENCE], ['text', action.text, DANGEROUS_COMMAND]];
  for (const [name, value, re] of where) {
    const m = value && re.exec(value);
    if (m) return { risky: true, why: `${name} says "${m[1].toLowerCase()}"` };
  }
  return { risky: false, why: '' };
}

// What happens to a proposed action at an access level:
//   block      never runs (Look only)
//   ask        ghost + Enter/"yes" (today's flow)
//   run-shown  shown briefly as it happens, then runs
//   run        runs without a ghost (an agent task on Autopilot, announced)
// kind 'task' is an agent start. stepMatches: the action belongs to the approved plan's current or next step.
function decide({ level, kind, risky = false, planApproved = false, stepMatches = false }) {
  if (!LEVELS.includes(level) || level === 'look') return 'block';
  if (level === 'ask' || risky) return 'ask';
  if (level === 'auto') return kind === 'task' ? 'run' : 'run-shown';
  if (kind === 'task') return 'ask'; // plan: the task is its own plan, approved once
  return planApproved && stepMatches ? 'run-shown' : 'ask';
}

// [STEP:k/n] of an action under an approved plan: the same step continuing (k = last) or the next one.
function stepMatches(step, plan, lastStep = 0) {
  if (!step || !plan?.steps?.length) return false;
  return step.n >= 1 && step.n <= plan.steps.length && (step.n === lastStep || step.n === lastStep + 1);
}

// Shared by speech delivery and execution so narration never bypasses an approval requirement.
function executionDecision(action, level, loop = {}) {
  const meta = ['plan', 'level'].includes(action.kind);
  const risk = meta ? { risky: false, why: '' } : riskOf(action, action.goal || loop.goal);
  const plan = !loop.state || ['observing', 'proposed', 'awaiting'].includes(loop.state) ? loop.plan : null;
  const matches = !action.replanned && stepMatches(action.step, plan, loop.lastStep);
  return { risk, matches, decision: meta ? 'ask' : decide({ level, kind: action.kind, risky: risk.risky, planApproved: !!plan, stepMatches: matches }) };
}

// Spoken commands: a short whole utterance like "switch to autopilot", "ask me every time", "dev mode".
const LEAD = "(?:(?:ok|okay|hey|buddy|please|now|so)\\s+)*(?:(?:switch|change|go|set|put|turn|move|use)(?:\\s+(?:it|yourself|access|the access|access level|the access level|level|mode))?(?:\\s+back)?(?:\\s+(?:to|into|on|in))?\\s+|back to\\s+)?";
const TAIL = "(?:\\s+(?:mode|level|access))?(?:\\s+(?:please|now|buddy|thanks))*";
const normalize = text => String(text || '').toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
function command(table, text) {
  const t = normalize(text);
  const words = t ? t.split(' ').length : 0;
  if (!words || words > 9) return null;
  for (const [id, alts] of table) if (new RegExp(`^${LEAD}(?:${alts})${TAIL}$`).test(t)) return id;
  return null;
}

const LEVEL_COMMANDS = [
  ['look', "look only|just look|looking only|look but don't touch|hands off|read only|view only|no actions|don't touch anything"],
  ['ask', "ask me every time|ask every time|ask every action|ask me every action|ask each time|ask me each time|ask each action|ask first|ask me first|ask for every action|confirm every action|confirm each action"],
  ['plan', "ask once|ask me once|ask once per task|ask me once per task|ask once a task|once per task|plan first|plan"],
  ['auto', "auto ?pilot|auto|automatic|full auto|fully automatic"],
];
// A lone word ("plan", "auto") is too easily something else; "autopilot" on its own is clear enough.
const levelCommand = text => (/\s/.test(normalize(text)) || /^auto ?pilot$/.test(normalize(text)) ? command(LEVEL_COMMANDS, text) : null);

// Text that looks like it is about a secret: refuse typing it when UI Automation can't tell us the field.
const CREDENTIAL = /\b(pass ?words?|pass ?codes?|pass ?phrases?|pins?|2fa|mfa|otp|one[- ]time (?:code|password)|verification code|security code|auth(?:entication)? code|secrets?|api[- ]?keys?|tokens?|card numbers?|credit card|debit card|cvv|cvc|ssn|social security)\b/i;
const credentialLike = text => CREDENTIAL.test(String(text || ''));

// Before typing: null when it may go ahead, or why not. focus is {isPassword, ...} from UI Automation,
// or null when that failed or timed out.
function typeRefusal(focus, { label = '', goal = '', text = '' } = {}) {
  if (focus?.isPassword) return 'password field';
  if (!focus && credentialLike(`${label} ${goal} ${text}`)) return 'looks like a credential and the field could not be checked';
  return null;
}

// Dev mode's batch of agent tasks -> {first, rest}: first is offered now, rest one at a time after it (in order).
// Ask once per task: the tasks that aren't risky share one approval (a 'task' action with `batch`); risky ones
// are still asked one by one. Every other level offers each task on its own (decide then asks, starts or blocks).
function splitTasks(tasks, level, risky = t => riskOf(t).risky) {
  const list = tasks.slice();
  if (level === 'plan') {
    const safe = list.filter(t => !risky(t));
    if (safe.length >= 2) return { first: { kind: 'task', batch: safe, title: `${safe.length} agent tasks`, instructions: '', folder: safe[0].folder, network: safe[0].network }, rest: list.filter(t => risky(t)) };
  }
  return { first: list.shift() || null, rest: list };
}

module.exports = { executionDecision, splitTasks, LEVELS, LEVEL_NAMES, riskOf, decide, stepMatches, levelCommand, credentialLike, typeRefusal, command };
