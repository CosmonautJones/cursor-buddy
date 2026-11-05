# Cursor Buddy input helper: reads one JSON command per line on stdin, injects it with SendInput and
# answers one JSON line. Coordinates are PHYSICAL screen pixels (the caller converts with
# screen.dipToScreenPoint). Ops: move {x,y} | button {button,down} | click {x,y,button,count}
# | type {text} | keys {vks:[...]} (press in order, release in reverse) or {keys:['ctrl','alt'], down}
# | scroll {x,y,delta} (120 per notch, negative = down) | drag {x1,y1,x2,y2} | fg
# | app -> {exe, title, pid} of the foreground window (read only: process name and window title).
# | focus -> {controlType, isPassword, name} of the focused element (Windows UI Automation).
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
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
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
    bool ext = (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B; // nav keys, insert, delete, win
    INPUT i = new INPUT(); i.type = 1; i.U.ki.wVk = vk; i.U.ki.dwFlags = (up ? 2u : 0u) | (ext ? 1u : 0u); return Send(i);
  }
  public static uint Wheel(int delta) {
    INPUT i = new INPUT(); i.type = 0; i.U.mi.dwFlags = 0x0800; i.U.mi.mouseData = unchecked((uint)delta); return Send(i);
  }
  // KEYEVENTF_UNICODE down/up per UTF-16 unit, in one SendInput call; newlines and tabs as real keys.
  public static uint Type(string s) {
    var list = new System.Collections.Generic.List<INPUT>();
    foreach (char ch in s) {
      if (ch == (char)13) continue;
      for (int up = 0; up < 2; up++) {
        INPUT i = new INPUT(); i.type = 1;
        if (ch == (char)10 || ch == (char)9) { i.U.ki.wVk = (ushort)(ch == (char)10 ? 0x0D : 0x09); i.U.ki.dwFlags = up == 1 ? 2u : 0u; }
        else { i.U.ki.wScan = ch; i.U.ki.dwFlags = 0x0004u | (up == 1 ? 2u : 0u); }
        list.Add(i);
      }
    }
    return list.Count == 0 ? 0 : SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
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
        Start-Sleep -Milliseconds 30
        $n = if ($c.count) { [int]$c.count } else { 1 }
        for ($k = 0; $k -lt $n; $k++) { [void][BuddyInput]::Mouse($b[0], 0, 0); [void][BuddyInput]::Mouse($b[1], 0, 0) }
        Reply @{ ok = $true }
      }
      'type' { [void][BuddyInput]::Type([string]$c.text); Reply @{ ok = $true } }
      'scroll' {
        [void][BuddyInput]::MoveTo([int]$c.x, [int]$c.y)
        Start-Sleep -Milliseconds 30
        # One wheel event per notch: Chromium scrolls at most ~300 px for a single event, whatever its delta.
        $d = [int]$c.delta; $n = [Math]::Max(1, [int][Math]::Floor([Math]::Abs($d) / 120))
        for ($k = 0; $k -lt $n; $k++) { [void][BuddyInput]::Wheel([int]($d / $n)); if ($k -lt $n - 1) { Start-Sleep -Milliseconds 15 } }
        Reply @{ ok = $true }
      }
      'drag' {
        [void][BuddyInput]::MoveTo([int]$c.x1, [int]$c.y1)
        Start-Sleep -Milliseconds 30
        [void][BuddyInput]::Mouse($btn.left[0], 0, 0)
        for ($k = 1; $k -le 12; $k++) {
          Start-Sleep -Milliseconds 15
          [void][BuddyInput]::MoveTo([int]($c.x1 + ($c.x2 - $c.x1) * $k / 12), [int]($c.y1 + ($c.y2 - $c.y1) * $k / 12))
        }
        Start-Sleep -Milliseconds 30
        [void][BuddyInput]::Mouse($btn.left[1], 0, 0)
        Reply @{ ok = $true }
      }
      'keys' {
        if ($c.vks) {
          $codes = @($c.vks | ForEach-Object { [uint16]$_ })
          foreach ($k in $codes) { [void][BuddyInput]::Key($k, $false) }
          [array]::Reverse($codes)
          foreach ($k in $codes) { [void][BuddyInput]::Key($k, $true) }
          Reply @{ ok = $true }; break
        }
        $names = @($c.keys); if (-not $c.down) { [array]::Reverse($names) }
        foreach ($k in $names) { [void][BuddyInput]::Key([uint16]$vk[[string]$k], -not $c.down) }
        Reply @{ ok = $true }
      }
      'fg' { Reply @{ ok = $true; hwnd = [int64][BuddyInput]::GetForegroundWindow() } }
      'app' {
        $h = [BuddyInput]::GetForegroundWindow(); $owner = [uint32]0
        [void][BuddyInput]::GetWindowThreadProcessId($h, [ref]$owner)
        $sb = New-Object System.Text.StringBuilder 512; [void][BuddyInput]::GetWindowText($h, $sb, 512)
        $exe = try { [System.Diagnostics.Process]::GetProcessById([int]$owner).ProcessName } catch { '' }
        Reply @{ ok = $true; exe = [string]$exe; title = $sb.ToString(); pid = [int]$owner }
      }
      'focus' {
        if (-not $script:uia) { Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes; $script:uia = $true } # loaded on first use (~0.4 s)
        $el = [System.Windows.Automation.AutomationElement]::FocusedElement
        # Chromium switches its accessibility tree on at the first UIA query and reports only its Pane then.
        if ($null -ne $el -and $el.Current.ControlType -eq [System.Windows.Automation.ControlType]::Pane) { Start-Sleep -Milliseconds 250; $el = [System.Windows.Automation.AutomationElement]::FocusedElement }
        if ($null -eq $el) { Reply @{ ok = $true; controlType = ''; isPassword = $false; name = '' }; break }
        $cur = $el.Current
        Reply @{ ok = $true; controlType = [string]$cur.ControlType.ProgrammaticName; isPassword = [bool]$cur.IsPassword; name = [string]$cur.Name }
      }
      default { Reply @{ ok = $false; error = "unknown op $($c.op)" } }
    }
  } catch { Reply @{ ok = $false; error = $_.Exception.Message } }
}
