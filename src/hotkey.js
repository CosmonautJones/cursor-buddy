// Push-to-talk state machine over uiohook keycodes. Pure: feed it keydown/keyup codes, plus the
// event's modifier flags ({ ctrlKey, altKey }) when known, so keyups the hook never saw (lock
// screen, Ctrl+Alt+Del, elevated windows) don't leave stale keys behind.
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

  const FLAGS = [[CTRL, 'ctrlKey'], [ALT, 'altKey'], [[K.Shift, K.ShiftRight], 'shiftKey'], [[K.Meta, K.MetaRight], 'metaKey']];
  const isMod = k => FLAGS.some(([ks]) => ks.includes(k));
  function resync(code, flags) {
    if (!flags || typeof flags.ctrlKey !== 'boolean') return;
    for (const k of held) {
      if (k === code) continue;
      const group = FLAGS.find(([ks]) => ks.includes(k));
      if (group) { if (!flags[group[1]]) held.delete(k); }
      // A modifier going down while another key is held is rare; that key is most likely stale.
      else if (isMod(code) && !c.keys.includes(k)) held.delete(k);
    }
  }

  return {
    keydown(code, flags) {
      resync(code, flags);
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
