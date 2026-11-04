// Pointing-accuracy fixture: renders a dense mock app at 3440x1440 CSS px offscreen, downsizes it to a
// 2048-wide JPEG q72 like captureScreens, and records the 12 target rects in image px.
// Run: node_modules\electron\dist\electron.exe scripts/point-probe/render.js  -> test-results/point-probe/
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const OUT = path.join(__dirname, '..', '..', 'test-results', 'point-probe');
const W = 3440, H = 1440;
const html = `<!doctype html><html><head><style>
body{margin:0;font:13px Segoe UI;background:#f3f4f6;color:#111;width:${W}px;height:${H}px;overflow:hidden}
.bar{display:flex;gap:6px;padding:6px;background:#e5e7eb;border-bottom:1px solid #ccc}
.bar button{font:12px Segoe UI;padding:3px 8px}
.side{position:absolute;left:0;top:40px;width:220px;bottom:0;background:#fff;border-right:1px solid #ddd}
.side div{padding:5px 12px}
.main{position:absolute;left:240px;top:50px;right:900px}
table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:3px 10px;font-size:12px}
.right{position:absolute;right:20px;top:60px;width:840px}
label{display:block;margin-top:10px}
input,select{font:12px Segoe UI}
</style></head><body>
<div class="bar">${['File', 'Edit', 'View', 'Insert', 'Format', 'Tools', 'Help', 'Undo', 'Redo', 'Bold', 'Italic', 'Share', 'Export', 'Settings'].map(t => `<button id="b-${t}">${t}</button>`).join('')}</div>
<div class="side">${['Inbox', 'Drafts', 'Sent', 'Archive', 'Spam', 'Trash', 'Projects', 'Reports', 'Calendar', 'Contacts', 'Tasks', 'Notes'].map(t => `<div id="s-${t}">${t}</div>`).join('')}</div>
<div class="main"><table><tr><th>ID</th><th>Name</th><th>Owner</th><th>Status</th><th>Due</th><th>Priority</th></tr>
${Array.from({ length: 30 }, (_, i) => `<tr><td>T-${100 + i}</td><td>Task number ${i}</td><td>${['Ana', 'Bo', 'Cy', 'Di'][i % 4]}</td><td id="st-${i}">${['Open', 'Done', 'Blocked'][i % 3]}</td><td>2026-11-${String(1 + i).padStart(2, '0')}</td><td>${['Low', 'Med', 'High'][i % 3]}</td></tr>`).join('')}</table></div>
<div class="right"><h3>Details</h3>
<label>Title <input id="f-title" value="Quarterly report"></label>
<label>Assignee <select id="f-assignee"><option>Ana</option></select></label>
<label>Notify by email <input type="checkbox" id="f-notify"></label>
<label>Tags <input id="f-tags" value="finance, q4"></label>
<div style="margin-top:20px"><button id="f-cancel">Cancel</button> <button id="f-save">Save changes</button> <button id="f-delete">Delete</button></div>
</div></body></html>`;
const TARGETS = {
  'the Export toolbar button': 'b-Export', 'the Italic toolbar button': 'b-Italic', 'the Help toolbar button': 'b-Help',
  'the Contacts item in the left sidebar': 's-Contacts', 'the Spam item in the left sidebar': 's-Spam',
  'the Status cell of task T-117': 'st-17', 'the Status cell of task T-104': 'st-4', 'the Status cell of task T-128': 'st-28',
  'the Notify by email checkbox': 'f-notify', 'the Tags text field': 'f-tags', 'the Save changes button': 'f-save', 'the Delete button': 'f-delete',
};
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: W, height: H, show: false, useContentSize: true, enableLargerThanScreen: true, webPreferences: { offscreen: true } });
  win.setContentSize(W, H);
  await win.loadURL('data:text/html,' + encodeURIComponent(html));
  await new Promise(r => setTimeout(r, 800));
  const rects = await win.webContents.executeJavaScript(`Object.fromEntries(Object.entries(${JSON.stringify(TARGETS)}).map(([k, id]) => { const r = document.getElementById(id).getBoundingClientRect(); return [k, [r.left, r.top, r.right, r.bottom]]; }))`);
  let img = await win.webContents.capturePage();
  const cap = img.getSize();
  img = img.resize({ width: 2048, height: Math.round(cap.height * 2048 / cap.width), quality: 'best' });
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'screen.jpg'), img.toJPEG(72));
  const size = img.getSize(), k = size.width / W; // CSS px -> image px
  const targets = Object.fromEntries(Object.entries(rects).map(([n, r]) => [n, r.map(v => v * k)]));
  fs.writeFileSync(path.join(OUT, 'targets.json'), JSON.stringify({ size, targets }, null, 1));
  console.log('wrote', OUT, JSON.stringify({ cap, size }));
  app.quit();
});
