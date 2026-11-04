// The buddy's state and its little monospace face (SPEC §8.3). Pure: loaded by overlay.html before
// overlay.js and required by tests. Every glyph is in Cascadia Mono or its Segoe UI Symbol fallback.
(function () {
  const FACES = {
    idle: '(•‿•)', listening: '(•o•)', thinking: '(◔_◔)', speaking: '(^◡^)', pointing: '(•◡•)→',
    awaiting: '(•_•)?', acting: '(ò_ó)', teaching: '(•◡•)✎', agents: '(•◡•)⚙', blocked: '(×_×)',
  };
  const SPEAKING_OPEN = '(^o^)';
  const STATES = Object.keys(FACES);

  // What the buddy is doing, from main's 'state' message plus whether it is pointing at something.
  // Most urgent first: an error, a question for the user, its own hands on the mouse, then the turn.
  function buddyState({ mode = 'idle', blocked, awaiting, acting, teaching, agents, pointing } = {}) {
    if (blocked) return 'blocked';
    if (awaiting) return 'awaiting';
    if (acting) return 'acting';
    if (mode === 'listening' || mode === 'thinking') return mode;
    if (mode === 'speaking') return pointing ? 'pointing' : 'speaking';
    if (pointing) return 'pointing';
    if (teaching) return 'teaching';
    if (agents > 0) return 'agents';
    return 'idle';
  }

  // style 'cursor': the face for the pill beside the pointer; 'ascii': the whole one-line figure, the
  // '◤' being the hotspot. open: the speaking mouth is open (alternates while talking). agents: running count.
  function faceFor(state, style = 'cursor', { open = false, agents = 0 } = {}) {
    let face = state === 'speaking' && open ? SPEAKING_OPEN : FACES[state] || FACES.idle;
    if (state === 'agents' && agents > 0) face += agents;
    return style === 'ascii' ? `◤${face}` : face;
  }

  const api = { FACES, STATES, buddyState, faceFor };
  globalThis.buddyFaces = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
