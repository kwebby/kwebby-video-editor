# Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
# © 2026 Kwebby · Ramanpal Singh. All rights reserved.
# Windows desktop helper for run.mjs: real clicks, key presses, native dialogs, screenshots and installer facts.
# Prints JSON. Written for Windows PowerShell 5.1 (C# 5), and text outside comments must be plain ASCII.
param(
  [Parameter(Mandatory = $true)][string]$Action,
  [string]$A = '',
  [string]$B = '',
  [string]$C = ''
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class WinInfo {
  public long Handle { get; set; }
  public int ProcessId { get; set; }
  public string Class { get; set; }
  public string Title { get; set; }
  public int Id { get; set; }
  public bool Visible { get; set; }
  public bool Enabled { get; set; }
  public int Left { get; set; }
  public int Top { get; set; }
  public int Right { get; set; }
  public int Bottom { get; set; }
}

public static class Desk {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    public ushort SpecVersion; public ushort DriverVersion; public ushort Size; public ushort DriverExtra;
    public uint Fields;
    public int PositionX; public int PositionY; public uint Orientation; public uint FixedOutput;
    public short Color; public short Duplex; public short YResolution; public short TTOption; public short Collate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string FormName;
    public ushort LogPixels;
    public uint BitsPerPel; public uint Width; public uint Height; public uint Flags; public uint Frequency;
    public uint ICMMethod; public uint ICMIntent; public uint MediaType; public uint DitherType;
    public uint Reserved1; public uint Reserved2; public uint PanningWidth; public uint PanningHeight;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  delegate bool EnumProc(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")]
  static extern IntPtr GetText(IntPtr h, uint msg, IntPtr size, StringBuilder s, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", EntryPoint = "PostMessageW")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "EnumDisplaySettingsW")]
  static extern bool EnumDisplaySettings(string device, int mode, ref DEVMODE dm);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "ChangeDisplaySettingsW")]
  static extern int ChangeDisplaySettings(ref DEVMODE dm, uint flags);

  static WinInfo Read(IntPtr h) {
    WinInfo w = new WinInfo();
    uint pid;
    RECT r;
    IntPtr ignored;
    GetWindowThreadProcessId(h, out pid);
    GetWindowRect(h, out r);
    StringBuilder cls = new StringBuilder(256);
    GetClassName(h, cls, cls.Capacity);
    // WM_GETTEXT also reads controls that belong to another program.
    StringBuilder text = new StringBuilder(1024);
    GetText(h, 0x000D, new IntPtr(text.Capacity), text, 2, 500, out ignored);
    w.Handle = h.ToInt64();
    w.ProcessId = (int)pid;
    w.Class = cls.ToString();
    w.Title = text.ToString();
    w.Id = GetDlgCtrlID(h);
    w.Visible = IsWindowVisible(h);
    w.Enabled = IsWindowEnabled(h);
    w.Left = r.Left; w.Top = r.Top; w.Right = r.Right; w.Bottom = r.Bottom;
    return w;
  }

  public static WinInfo[] Windows() {
    List<WinInfo> list = new List<WinInfo>();
    EnumWindows(delegate(IntPtr h, IntPtr d) { if (IsWindowVisible(h)) list.Add(Read(h)); return true; }, IntPtr.Zero);
    return list.ToArray();
  }

  public static WinInfo[] Children(long parent) {
    List<WinInfo> list = new List<WinInfo>();
    EnumChildWindows(new IntPtr(parent), delegate(IntPtr h, IntPtr d) { if (IsWindowVisible(h)) list.Add(Read(h)); return true; }, IntPtr.Zero);
    return list.ToArray();
  }

  static int Owner(IntPtr h) {
    uint pid;
    GetWindowThreadProcessId(h, out pid);
    return (int)pid;
  }

  public static int OwnerAt(int x, int y) {
    POINT p = new POINT();
    p.X = x;
    p.Y = y;
    return Owner(WindowFromPoint(p));
  }

  public static int ForegroundOwner() { return Owner(GetForegroundWindow()); }

  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    Thread.Sleep(150);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    Thread.Sleep(60);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }

  public static bool Focus(long handle) {
    IntPtr h = new IntPtr(handle);
    if (GetForegroundWindow() == h) return true;
    // Windows may refuse to change the focus without input. Never press a key to get around that, as it would go to
    // whichever program is in front. Bring the window to the top (0x13: don't move, resize or focus it), so the caller
    // can click it instead.
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x13);
    SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x13);
    SetForegroundWindow(h);
    Thread.Sleep(400);
    return GetForegroundWindow() == h;
  }

  public static string Resolution(int width, int height) {
    SortedSet<string> modes = new SortedSet<string>();
    DEVMODE dm = new DEVMODE();
    dm.Size = (ushort)Marshal.SizeOf(typeof(DEVMODE));
    for (int i = 0; EnumDisplaySettings(null, i, ref dm); i++) {
      modes.Add(dm.Width + "x" + dm.Height);
      if (dm.Width == width && dm.Height == height) {
        int code = ChangeDisplaySettings(ref dm, 0);
        return code == 0 ? "ok" : "error " + code;
      }
    }
    return "not available; this display has: " + string.Join(", ", modes);
  }
}
'@
[void][Desk]::SetProcessDPIAware()

function Out-Json($value) { ConvertTo-Json -InputObject $value -Compress -Depth 5 }

function Save-Screen([string]$path) {
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bitmap = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.CopyFromScreen($b.Left, $b.Top, 0, 0, $bitmap.Size)
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
}

function Get-Name([int]$id) {
  $process = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($process) { return "$($process.Name).exe" }
  return 'an unknown program'
}

# Real clicks and keys must never reach another program, such as a Windows message on top of the app.
function Assert-Program([int]$id, [string]$expected, [string]$what) {
  $name = Get-Name $id
  if ($name -ne $expected) { throw "The $what would go to $name, not $expected" }
}

function Read-Default([string]$key) {
  if (-not (Test-Path -LiteralPath $key)) { return $null }
  return (Get-Item -LiteralPath $key).GetValue('')
}

switch ($Action) {
  # windows: every visible window
  'windows' { Out-Json @([Desk]::Windows()) }

  # children <window>: its visible controls
  'children' { Out-Json @([Desk]::Children([long]$A)) }

  # screenshot <file>
  'screenshot' { Save-Screen $A; Out-Json @{ saved = $A } }

  # screen: size and work area (without the taskbar)
  'screen' {
    $s = [System.Windows.Forms.Screen]::PrimaryScreen
    Out-Json @{ width = $s.Bounds.Width; height = $s.Bounds.Height; workLeft = $s.WorkingArea.Left; workTop = $s.WorkingArea.Top
      workRight = $s.WorkingArea.Right; workBottom = $s.WorkingArea.Bottom }
  }

  # resolution <width> <height>
  'resolution' { Out-Json @{ result = [Desk]::Resolution([int]$A, [int]$B) } }

  # focus <window>: bring it to the top and try to focus it, without sending any input
  'focus' { Out-Json @{ focused = [Desk]::Focus([long]$A) } }

  # click <x> <y> <program.exe>, keys <SendKeys text> <program.exe>, paste <text> <program.exe> (replaces the field's text).
  # They stop if the click or keys would go to any other program.
  'click' {
    Assert-Program ([Desk]::OwnerAt([int]$A, [int]$B)) $C 'click'
    [Desk]::Click([int]$A, [int]$B)
    Out-Json @{ clicked = $true }
  }
  'keys' {
    Assert-Program ([Desk]::ForegroundOwner()) $B 'keys'
    [System.Windows.Forms.SendKeys]::SendWait($A)
    Out-Json @{ sent = $A }
  }
  'paste' {
    Assert-Program ([Desk]::ForegroundOwner()) $B 'text'
    [System.Windows.Forms.Clipboard]::SetText($A)
    [System.Windows.Forms.SendKeys]::SendWait('^a')
    Start-Sleep -Milliseconds 150
    Assert-Program ([Desk]::ForegroundOwner()) $B 'text'
    [System.Windows.Forms.SendKeys]::SendWait('^v')
    Start-Sleep -Milliseconds 400
    Out-Json @{ pasted = $A }
  }

  # first-use: close Windows' "Choose privacy settings" screen without choosing anything. Only for a temporary test PC:
  # GitHub's Arm machines start with this screen over the whole desktop. Other programs are never closed.
  'first-use' {
    $policy = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE'
    if (-not (Test-Path $policy)) { [void](New-Item -Path $policy -Force) }
    Set-ItemProperty -Path $policy -Name DisablePrivacyExperience -Value 1 -Type DWord
    $known = @('WWAHost.exe', 'CloudExperienceHost.exe', 'UserOOBEBroker.exe')
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $seen = New-Object System.Collections.ArrayList
    for ($i = 0; $i -lt 5; $i++) {
      $id = [Desk]::OwnerAt([int]($bounds.Width / 2), [int]($bounds.Height / 2))
      $name = Get-Name $id
      [void]$seen.Add($name)
      if ($known -notcontains $name) { break }
      Stop-Process -Id $id -Force
      Start-Sleep -Seconds 4
    }
    if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) {
      Start-Process explorer.exe
      Start-Sleep -Seconds 8
    }
    Out-Json @{ onTop = $seen; foreground = (Get-Name ([Desk]::ForegroundOwner()))
      running = @(Get-Process | Where-Object { $_.Name -match 'OOBE|WWAHost|CloudExperience|explorer' } | ForEach-Object { $_.Name }) }
  }

  # close <window>: the same as its close button
  'close' { Out-Json @{ closed = [Desk]::PostMessage([IntPtr][long]$A, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) } }

  # press <window> <button text>: press a button in a message box
  'press' {
    $buttons = @([Desk]::Children([long]$A) | Where-Object { $_.Class -eq 'Button' })
    $button = $buttons | Where-Object { $_.Title.Replace('&', '') -eq $B } | Select-Object -First 1
    if ($button) { [void][Desk]::PostMessage([IntPtr]$button.Handle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) }
    Out-Json @{ pressed = [bool]$button; buttons = @($buttons | ForEach-Object { $_.Title.Replace('&', '') }) }
  }

  # open <file>: open it the way a double-click in Explorer does
  'open' {
    $start = New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName = $A
    $start.UseShellExecute = $true
    [void][System.Diagnostics.Process]::Start($start)
    Out-Json @{ opened = $A }
  }

  # processes <name.exe>: running copies and their command lines
  'processes' {
    $list = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq $A } | ForEach-Object {
        @{ id = [int]$_.ProcessId; path = $_.ExecutablePath; command = $_.CommandLine }
      })
    Out-Json $list
  }

  # wizard <title part> <screenshot folder> <prefix>: go through an installer or uninstaller, pressing its main button on every page
  'wizard' {
    $pages = New-Object System.Collections.ArrayList
    $last = ''
    $pressedAt = Get-Date
    $missing = 0
    $deadline = (Get-Date).AddSeconds(240)
    while ((Get-Date) -lt $deadline -and $pages.Count -lt 15) {
      $window = [Desk]::Windows() | Where-Object { $_.Class -eq '#32770' -and $_.Title -like "*$A*" } | Select-Object -First 1
      if (-not $window) {
        $missing++
        if ($pages.Count -gt 0 -and $missing -ge 6) { break }
        Start-Sleep -Milliseconds 500
        continue
      }
      $missing = 0
      $controls = @([Desk]::Children($window.Handle))
      $next = $controls | Where-Object { $_.Id -eq 1 -and $_.Class -eq 'Button' } | Select-Object -First 1
      $texts = @($controls | Where-Object { $_.Title -and $_.Class -ne 'SysListView32' } | ForEach-Object { $_.Title })
      $now = "$($window.Handle) $($texts -join '|')"
      if ($next -and $next.Enabled -and $now -ne $last) {
        Start-Sleep -Milliseconds 700
        Save-Screen (Join-Path $B ("{0}-{1:d2}.png" -f $C, ($pages.Count + 1)))
        [void]$pages.Add(@{ title = $window.Title; texts = $texts; pressed = $next.Title.Replace('&', '') })
        $last = $now
        $pressedAt = Get-Date
        [void][Desk]::PostMessage([IntPtr]$next.Handle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
      } elseif ($next -and $next.Enabled -and ((Get-Date) - $pressedAt).TotalSeconds -gt 8) {
        $pressedAt = Get-Date
        [void][Desk]::PostMessage([IntPtr]$next.Handle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
      }
      Start-Sleep -Milliseconds 800
    }
    Out-Json @{ pages = $pages; finished = ((Get-Date) -lt $deadline) }
  }

  # installed <name>: registry entries and shortcuts
  'installed' {
    $classes = 'Registry::HKEY_CURRENT_USER\Software\Classes'
    $entries = @('HKCU', 'HKLM' | ForEach-Object {
        Get-ItemProperty "${_}:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue
      } | Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -like "$A*" } | ForEach-Object {
        @{ key = $_.PSPath; name = $_.DisplayName; version = $_.DisplayVersion; publisher = $_.Publisher; uninstall = $_.UninstallString
          icon = $_.DisplayIcon }
      })
    $shell = New-Object -ComObject WScript.Shell
    $explorer = New-Object -ComObject Shell.Application
    $folders = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))
    $shortcuts = @($folders | ForEach-Object { Get-ChildItem -LiteralPath $_ -Filter "$A*.lnk" -Recurse -ErrorAction SilentlyContinue } | ForEach-Object {
        $item = $explorer.Namespace($_.DirectoryName).ParseName($_.Name)
        @{ file = $_.FullName; target = $shell.CreateShortcut($_.FullName).TargetPath; appId = $item.ExtendedProperty('System.AppUserModel.ID') }
      })
    Out-Json @{
      fileType = (Read-Default "$classes\.veproj")
      command = (Read-Default "$classes\Video Editor Project\shell\open\command")
      icon = (Read-Default "$classes\Video Editor Project\DefaultIcon")
      entries = $entries
      shortcuts = $shortcuts
    }
  }

  default { throw "Unknown action: $Action" }
}
