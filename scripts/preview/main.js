// Renders sample annotations + a sketch over the synthetic screenshot -> test-results/marks-preview.png
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs');
const { parseTag } = require('../../src/prompt');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1000, height: 650, show: false, webPreferences: { preload: undefined, contextIsolation: false } });
  await win.loadFile(path.join(__dirname, 'preview.html'));
  const tags = ['[CIRCLE:120,330,34:Work order:screen1]', '[ARROW:420,120,250,330:open this:screen1]', '[BOX:60,290,940,380:screen1]',
    '[HIGHLIGHT:60,420,600,450:screen1]', '[UNDERLINE:60,520,400,520:screen1]', '[SKETCH:Work order flow|Open->In progress:assign|In progress->Done:verify|Open->Cancelled]'];
  const marks = tags.map(parseTag).map(m => (m.kind === 'sketch' ? { ...m, anchorX: 560, anchorY: 380 } : m));
  await win.webContents.executeJavaScript(`fire('cursor',{x:470,y:90}); fire('state',{mode:'speaking'}); fire('point',{x:150,y:300,label:'WO-1042'}); ${marks.map(m => `fire('mark', ${JSON.stringify(m)});`).join('')}`);
  await new Promise(r => setTimeout(r, 3500));
  const img = await win.webContents.capturePage();
  const out = path.join(__dirname, '..', '..', 'test-results', 'marks-preview.png');
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, img.toPNG());
  console.log('wrote', out); app.quit();
});
