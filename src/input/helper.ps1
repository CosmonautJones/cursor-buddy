# Cursor Buddy input helper: reads one JSON command per line on stdin, injects it with SendInput and
# answers one JSON line. Coordinates are PHYSICAL screen pixels (the caller converts with
# screen.dipToScreenPoint). Ops: move {x,y} | button {button,down} | click {x,y,button,count}
# | keys {keys:['ctrl','alt'], down} | fg. Minimal for now; the computer-use task extends it.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BuddyInput {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);

  static uint Send(INPUT i) { return SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT))); }
  public static uint Mouse(uint flags, int dx, int dy) {
    INPUT i = new INPUT(); i.type = 0; i.U.mi.dwFlags = flags; i.U.mi.dx = dx; i.U.mi.dy = dy; return Send(i);
  }
  // Absolute move over the whole virtual desktop (so hooks and apps see a real mouse move).
  public static uint MoveTo(int x, int y) {
    SetCursorPos(x, y);
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    int nx = (int)Math.Round((x - vx) * 65535.0 / Math.Max(1, vw - 1)), ny = (int)Math.Round((y - vy) * 65535.0 / Math.Max(1, vh - 1));
    return Mouse(0x0001 | 0x8000 | 0x4000, nx, ny); // MOVE | ABSOLUTE | VIRTUALDESK
  }
  public static uint Key(ushort vk, bool up) {
    INPUT i = new INPUT(); i.type = 1; i.U.ki.wVk = vk; i.U.ki.dwFlags = up ? 2u : 0u; return Send(i);
  }
}
'@
[void][BuddyInput]::SetProcessDpiAwarenessContext([IntPtr]-4) # per-monitor v2: physical pixels

$vk = @{ ctrl = 0x11; alt = 0x12; shift = 0x10; win = 0x5B }
$btn = @{ left = @(0x0002, 0x0004); right = @(0x0008, 0x0010); middle = @(0x0020, 0x0040) }

function Reply($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
Reply @{ ready = $true; pid = $PID }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if (-not $line.Trim()) { continue }
  try {
    $c = $line | ConvertFrom-Json
    $b = if ($c.button) { $btn[[string]$c.button] } else { $btn.left }
    switch ($c.op) {
      'move' { [void][BuddyInput]::MoveTo([int]$c.x, [int]$c.y); Reply @{ ok = $true } }
      'button' { [void][BuddyInput]::Mouse($(if ($c.down) { $b[0] } else { $b[1] }), 0, 0); Reply @{ ok = $true } }
      'click' {
        [void][BuddyInput]::MoveTo([int]$c.x, [int]$c.y)
        $n = if ($c.count) { [int]$c.count } else { 1 }
        for ($k = 0; $k -lt $n; $k++) { [void][BuddyInput]::Mouse($b[0], 0, 0); [void][BuddyInput]::Mouse($b[1], 0, 0) }
        Reply @{ ok = $true }
      }
      'keys' {
        $names = @($c.keys); if (-not $c.down) { [array]::Reverse($names) }
        foreach ($k in $names) { [void][BuddyInput]::Key([uint16]$vk[[string]$k], -not $c.down) }
        Reply @{ ok = $true }
      }
      'fg' { Reply @{ ok = $true; hwnd = [int64][BuddyInput]::GetForegroundWindow() } }
      default { Reply @{ ok = $false; error = "unknown op $($c.op)" } }
    }
  } catch { Reply @{ ok = $false; error = $_.Exception.Message } }
}
