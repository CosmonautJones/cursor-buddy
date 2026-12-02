// Stands in for src/preload.js: the panel's window.buddy, answered from the probe (no main.js).
const { ipcRenderer } = require('electron');
const handlers = {};
const answers = ipcRenderer.sendSync('probe:answers');
window.buddy = {
  send() {},
  invoke: async c => (c in answers ? answers[c] : null),
  on: (c, f) => (handlers[c] ||= []).push(f),
};
ipcRenderer.on('probe:fire', (_e, c, d) => (handlers[c] || []).forEach(f => f(d)));
