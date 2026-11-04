// Renders scripts/helper-probe/email.html (a webmail screen with an open reply box) to
// test/fixtures/email-screen.png for scripts/helper-probe.mjs. Run: npx electron scripts/helper-probe/render.js
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 760, show: false, useContentSize: true });
  await win.loadFile(path.join(__dirname, 'email.html'));
  await new Promise(r => setTimeout(r, 500));
  const out = path.join(__dirname, '..', '..', 'test', 'fixtures', 'email-screen.png');
  fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG());
  console.log('wrote', out);
  app.quit();
});
