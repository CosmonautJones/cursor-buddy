const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('buddy', {
  send: (channel, data) => ipcRenderer.send(channel, data),
  invoke: (c, d) => ipcRenderer.invoke(c, d),
  on: (channel, cb) => ipcRenderer.on(channel, (_e, data) => cb(data)),
});
