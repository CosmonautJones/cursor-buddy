// npx electron scripts/overlay-top-check/main.js
// A window built like the overlay is pushed under every other window from outside (SetWindowPos HWND_BOTTOM),
// then raised the way main's raiseOverlays does. Passes when no ordinary window is above it afterwards and the
// topmost flag is set. Shows nothing: the window is transparent and click-through. ~10 s.
const { app, BrowserWindow, screen } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-top-check-')));
const PS = `
param([long]$Hwnd, [string]$Do = '')
Add-Type @'
using System; using System.Runtime.InteropServices;
public class K {
  [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  public static string State(IntPtr t) { int above = 0; for (IntPtr h = GetTopWindow(IntPtr.Zero); h != IntPtr.Zero; h = GetWindow(h, 2)) { if (h == t) return above + " " + ((GetWindowLong(h, -20) & 8) != 0 ? 1 : 0); if (IsWindowVisible(h) && (GetWindowLong(h, -20) & 8) == 0) above++; } return "-1 0"; }
}
'@
if ($Do -eq 'bottom') { [void][K]::SetWindowPos([IntPtr]$Hwnd, [IntPtr]1, 0, 0, 0, 0, 0x13) }
[K]::State([IntPtr]$Hwnd)
`;

app.whenReady().then(async () => {
  const script = path.join(app.getPath('userData'), 'state.ps1');
  fs.writeFileSync(script, PS);
  // -> { above: ordinary visible windows above ours, topmost: its flag }. Async: SetWindowPos from outside waits
  // for this process's message loop, so a blocking call here would deadlock.
  const state = (hwnd, act = '') => new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Hwnd', String(hwnd), '-Do', act], { encoding: 'utf8', timeout: 20_000 }, (err, out) => {
    if (err) return reject(err);
    const [above, topmost] = out.trim().split(' ').map(Number);
    resolve({ above, topmost: !!topmost });
  }));
  const d = screen.getPrimaryDisplay();
  const win = new BrowserWindow({ ...d.bounds, transparent: true, frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false });
  win.setAlwaysOnTop(true, 'screen-saver'); win.setIgnoreMouseEvents(true); win.setContentProtection(true);
  await win.loadURL('data:text/html,<body style="background:transparent"></body>');
  win.setBounds(d.bounds); win.showInactive();
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE(0);
  const created = await state(hwnd), pushed = await state(hwnd, 'bottom');
  win.setAlwaysOnTop(false); win.setAlwaysOnTop(true, 'screen-saver'); // raiseOverlays in src/main.js
  const raised = await state(hwnd);
  const ok = created.above === 0 && pushed.above > 0 && raised.above === 0 && raised.topmost;
  console.log(JSON.stringify({ ok, created, pushed, raised }));
  app.exit(ok ? 0 : 1);
}).catch(err => { console.error(err.message); app.exit(1); });
