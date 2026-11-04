// Buddy modes: a prompt preset plus small behaviour switches each, independent of the access level.
// Data only plus the spoken "switch to ... mode" parser. Pure, unit tested.
const { command } = require('./policy');

// styleLine goes into every turn as "Style: ...". voice false: captions only. motion 'minimal': no flights.
// lessonOnHowTo: a how-to question starts a lesson. maxTasks: TASK tags one answer may carry; boardVisible: the
// agent strip by the buddy shows whenever there are tasks, not only while one runs. keepMarks: drawings stay up after
// the answer (no 9 s fade) until the user moves on (SPEC §10.7).
const MODES = {
  buddy: {
    id: 'buddy', name: 'Buddy', badge: 'B', voice: true, motion: 'full', lessonOnHowTo: false, maxTasks: 1, boardVisible: false, keepMarks: false,
    styleLine: 'everyday companion: short, warm spoken answers; point and draw.',
  },
  learner: {
    id: 'learner', name: 'Learner', badge: 'L', voice: true, motion: 'full', lessonOnHowTo: true, maxTasks: 1, boardVisible: false, keepMarks: true,
    styleLine: "learner: lead the user, explain why, coach step by step, check their work and give best-practice tips; prefer showing over doing (offer to do a step only when asked).",
  },
  dev: {
    id: 'dev', name: 'Dev', badge: 'D', voice: true, motion: 'full', lessonOnHowTo: false, maxTasks: 3, boardVisible: true, keepMarks: false,
    styleLine: 'dev: technical and terse; prefer delegating real work (scripts, code edits, research in the work folder) to background agents, up to 3 independent TASKs at once; short status updates.',
  },
  focus: {
    id: 'focus', name: 'Focus', badge: 'F', voice: false, motion: 'minimal', lessonOnHowTo: false, maxTasks: 1, boardVisible: false, keepMarks: false,
    styleLine: 'focus: the user is in a meeting or call and reads captions only; answer in one short sentence.',
  },
};
const MODE_IDS = Object.keys(MODES);
const modeFor = id => MODES[id] || MODES.buddy;

// "switch to dev mode", "learner mode", "quiet mode", "back to normal mode". Needs "mode" or a switch verb.
const MODE_COMMANDS = [
  ['dev', 'dev|developer|dev agent|agent|agents|orchestration|agent orchestration|coding'],
  ['learner', 'learner|learning|teacher|teach|teaching|lesson|lessons|coach|coaching'],
  ['focus', 'focus|quiet|silent|meeting|captions only|do not disturb'],
  ['buddy', 'normal|buddy|default|regular|companion|everyday'],
];
function modeCommand(text) {
  const t = String(text || '').toLowerCase();
  if (!/\bmode\b|\b(switch|change|go|set|put|turn|move|use)\b/.test(t)) return null;
  return command(MODE_COMMANDS, text);
}

module.exports = { MODES, MODE_IDS, modeFor, modeCommand };
