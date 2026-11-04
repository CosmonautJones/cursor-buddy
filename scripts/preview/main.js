// Renders sample annotations + a sketch over the synthetic screenshot -> test-results/marks-preview.png,
// numbered steps with pins, a spotlight and a sketch beside marks (marks-steps-preview.png), then the transient buddy hidden while idle (buddy-hidden-preview.png) and the captions bubble (captions-preview.png).
const { app, BrowserWindow } = require('electron');
const path = require('node:path'), fs = require('node:fs');
const { parseTag, StreamParser, numberSteps } = require('../../src/prompt');
async function logOverlaps(win, name) {
  const n = await win.webContents.executeJavaScript('buddyLayout.countOverlaps(buddyLabels())');
  console.log(`${name} label overlaps: ${n}`);
}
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
  const marks = tags.map(parseTag).map(m => (m.kind === 'sketch' ? { ...m, anchorX: 470, anchorY: 90 } : m)); // the sketch anchor is the cursor, as in main
  await win.webContents.executeJavaScript(`fire('cursor',{x:470,y:90}); fire('state',{mode:'speaking'}); fire('point',{x:150,y:300,label:'WO-1042'}); ${marks.map(m => `fire('mark', ${JSON.stringify(m)});`).join('')}`);
  await new Promise(r => setTimeout(r, 3500));
  await capture(win, 'marks-preview.png');
  await logOverlaps(win, 'marks-preview');

  // Numbered steps: four POINTs in one sentence (the buddy flies to the first, the rest become pins),
  // then a circle, a spotlight and a sketch beside the cursor, all parsed from a raw answer.
  await win.loadFile(path.join(__dirname, 'preview.html'));
  const answer = 'These are the controls. [POINT:115,211:Filter:screen1][POINT:118,270:Order:screen1][POINT:295,270:Task:screen1][POINT:478,270:Status:screen1] '
    + 'Filter first, then read the columns. [CIRCLE:123,330,30:WO-1042:screen1] This order is open. [SPOTLIGHT:60,305,700,355:Open row:screen1] '
    + 'Focus on this row. [SKETCH:Flow|Open->In progress:assign|In progress->Done:verify] It moves like this.';
  const parser = new StreamParser();
  const segs = numberSteps([...parser.push(answer), ...parser.end()]);
  const fires = [`fire('cursor',{x:640,y:440}); fire('state',{mode:'speaking'});`];
  for (const s of segs) {
    if (s.point) fires.push(`fire('point', ${JSON.stringify(s.point)});`);
    for (const m of s.marks) fires.push(`fire('mark', ${JSON.stringify(m.kind === 'sketch' ? { ...m, anchorX: 640, anchorY: 440 } : m)});`);
  }
  await win.webContents.executeJavaScript(fires.join(''));
  await new Promise(r => setTimeout(r, 3500));
  await capture(win, 'marks-steps-preview.png');
  await logOverlaps(win, 'marks-steps-preview');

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
