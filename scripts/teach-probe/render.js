// Teach-probe fixture B: the synthetic work-order screen after the lesson goal is reached (the status
// filter shows "Open" and only WO-1042 is listed), rendered from HTML at 1000x650 like synthetic-screen.png.
// Run by scripts/teach-probe.mjs: node_modules\electron\dist\electron.exe scripts/teach-probe/render.js
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const OUT = path.join(__dirname, '..', '..', 'test-results', 'teach-probe', 'fixture-b.png');
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;width:1000px;height:650px;overflow:hidden;background:#f0f4f8;color:#1f3448;font-family:"Segoe UI",sans-serif}
main{padding:52px 43px}
h1{margin:0 0 34px;font-size:46px;color:#163450}
p{margin:0 0 22px;font-size:21px}
select{font-size:20px;width:145px;height:30px;color:#000;background:#fff;border:1px solid #767676;border-radius:2px;font-family:"Segoe UI",sans-serif}
table{margin-top:22px;border-spacing:26px 0;margin-left:-26px;font-size:22px}
th{font-weight:700;padding-bottom:30px;color:#163450}
td{padding:0}
</style></head><body><main>
<h1>Synthetic workshop work orders</h1>
<p>Test fixture. No real user information.</p>
<select><option>All statuses</option><option selected>Open</option><option>In progress</option><option>Done</option></select>
<table><tr><th>Order</th><th>Task</th><th>Status</th></tr><tr><td>WO-1042</td><td>Inspect conveyor</td><td>Open</td></tr></table>
</main></body></html>`;
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1000, height: 650, show: false, useContentSize: true, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise(r => setTimeout(r, 600));
  let img = await win.webContents.capturePage();
  if (img.getSize().width !== 1000) img = img.resize({ width: 1000, height: 650, quality: 'best' });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, img.toPNG());
  console.log('wrote', OUT, JSON.stringify(img.getSize()));
  app.quit();
});
