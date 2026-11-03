// Renders sample annotations + a sketch over the synthetic screenshot -> test-results/marks-preview.png,
// then the transient buddy hidden while idle (buddy-hidden-preview.png) and the captions bubble (captions-preview.png).
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs');
const { parseTag } = require('../../src/prompt');
async function capture(win, name) {
  const img = await win.webContents.capturePage();
  const out = path.join(__dirname, '..', '..', 'test-results', name);
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, img.toPNG());
  console.log('wrote', out);
}
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1000, height: 650, show: false, webPreferences: { preload: undefined, contextIsolation: false } });
  await win.loadFile(path.join(__dirname, 'preview.html'));
  const tags = ['[CIRCLE:120,330,34:Work order:screen1]', '[ARROW:420,120,250,330:open this:screen1]', '[BOX:60,290,940,380:screen1]',
    '[HIGHLIGHT:60,420,600,450:screen1]', '[UNDERLINE:60,520,400,520:screen1]', '[SKETCH:Work order flow|Open->In progress:assign|In progress->Done:verify|Open->Cancelled]'];
  const marks = tags.map(parseTag).map(m => (m.kind === 'sketch' ? { ...m, anchorX: 560, anchorY: 380 } : m));
  await win.webContents.executeJavaScript(`fire('cursor',{x:470,y:90}); fire('state',{mode:'speaking'}); fire('point',{x:150,y:300,label:'WO-1042'}); ${marks.map(m => `fire('mark', ${JSON.stringify(m)});`).join('')}`);
  await new Promise(r => setTimeout(r, 3500));
  await capture(win, 'marks-preview.png');

  // Transient buddy hidden while idle, then the captions bubble (buddy visible again while speaking).
  await win.loadFile(path.join(__dirname, 'preview.html'));
  await win.webContents.executeJavaScript(`fire('settings',{captions:true,alwaysShow:false}); fire('cursor',{x:360,y:260}); fire('state',{mode:'idle'});`);
  await new Promise(r => setTimeout(r, 600));
  await capture(win, 'buddy-hidden-preview.png');
  const said = ['To export, open the File menu in the top left corner and choose Export as PDF.',
    'Then pick a folder, give it a name, and hit Save. The progress bar shows at the bottom while it writes.'];
  await win.webContents.executeJavaScript(`fire('state',{mode:'speaking'}); fire('caption',{role:'user',text:'where do I export this?'}); ${said.map(t => `fire('caption',{role:'buddy',text:${JSON.stringify(t)},append:true});`).join('')}`);
  await new Promise(r => setTimeout(r, 1500));
  await capture(win, 'captions-preview.png');
  app.quit();
});
