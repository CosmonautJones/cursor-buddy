// Creates "Cursor Buddy" shortcuts on the Desktop and in the Start menu that launch this checkout with
// Electron directly (no console window), using assets/app-icon.ico. Run with `npm run shortcuts`.
// Windows has no supported way to pin to the taskbar from code: right-click the Start menu entry > Pin to taskbar.
const { app, shell } = require('electron');
const path = require('node:path');
const root = path.join(__dirname, '..');
const target = process.execPath; // node_modules/electron/dist/electron.exe
const opts = {
  target, args: `"${root}"`, cwd: root, icon: path.join(root, 'assets', 'app-icon.ico'), iconIndex: 0,
  description: 'Cursor Buddy: hold Ctrl+Alt and talk', appUserModelId: 'com.cosmonautjones.cursorbuddy',
};
const places = [
  path.join(app.getPath('desktop'), 'Cursor Buddy.lnk'),
  path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Cursor Buddy.lnk'),
];
let ok = true;
for (const p of places) {
  const done = shell.writeShortcutLink(p, require('node:fs').existsSync(p) ? 'replace' : 'create', opts);
  console.log(`${done ? 'wrote' : 'FAILED'} ${p}`);
  ok = ok && done;
}
app.exit(ok ? 0 : 1);
