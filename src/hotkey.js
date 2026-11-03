// Push-to-talk state machine over uiohook keycodes. Pure: feed it keydown/keyup codes.
function createHotkey(combo, { onBegin = () => {}, onEnd = () => {}, onCancel = () => {} } = {}, keys = null) {
  const K = keys || require('uiohook-napi').UiohookKey;
  const CTRL = [K.Ctrl, K.CtrlRight], ALT = [K.Alt, K.AltRight];
  const held = new Set();
  let listening = false, blocked = false;
  const has = list => list.some(k => held.has(k));

  // Per combo: keys that belong to it, when to begin, and which releases end it.
  const COMBOS = {
    'ctrl-alt': { keys: [...CTRL, ...ALT], begin: () => has(CTRL) && has(ALT) && held.size === 2, ends: [...CTRL, ...ALT] },
    'right-alt': { keys: [K.AltRight, ...CTRL], begin: () => held.has(K.AltRight) && (held.size === 1 || (held.size === 2 && has(CTRL))), ends: [K.AltRight] }, // Ctrl+AltRight = AltGr
    'ctrl-space': { keys: [...CTRL, K.Space], begin: () => has(CTRL) && held.has(K.Space) && held.size === 2, ends: [...CTRL, K.Space] },
  };
  let c = COMBOS[combo] || COMBOS['ctrl-alt'];

  return {
    keydown(code) {
      held.add(code);
      if (!listening) { if (!blocked && c.begin()) { listening = true; onBegin(); } }
      else if (!c.keys.includes(code)) { listening = false; blocked = true; onCancel(); } // a shortcut using our modifiers, not us
    },
    keyup(code) {
      held.delete(code);
      if (c.keys.includes(code)) blocked = false;
      if (listening && c.ends.includes(code)) { listening = false; onEnd(); }
    },
    setCombo(next) { if (listening) onCancel(); this.reset(); c = COMBOS[next] || COMBOS['ctrl-alt']; },
    reset() { held.clear(); listening = false; blocked = false; },
    get listening() { return listening; },
  };
}

module.exports = { createHotkey };
