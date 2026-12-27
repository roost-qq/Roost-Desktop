# Only invoked against a child of the isolated tray test. Never send system-wide keys.
param(
    [Parameter(Mandatory)][int]$ChildId,
    [Parameter(Mandatory)][ValidateSet('cancel','accept','veto','retry')][string]$Decision,
    [Parameter(Mandatory)][ValidateSet('install','uninstall')][string]$Operation
)
$ErrorActionPreference = 'Stop'
$folder = Get-Item -LiteralPath .
if ($folder.Parent.FullName -ne (Join-Path (Split-Path -Parent $PSScriptRoot) '.test-tmp') -or
    !$folder.Name.StartsWith('p1902-tray-')) { throw 'Expected an isolated test directory' }
$child = Get-Process -Id $ChildId
if ($child.Path -ne (Join-Path $folder.FullName "fixture-$Operation.exe")) { throw 'Wrong test executable' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class TestDialog {
  delegate bool EnumProc(IntPtr hwnd, IntPtr state);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr state);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr hwnd, int id);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetDlgItemText(IntPtr hwnd, int id, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  public static bool Click(uint child, string needle, string path, int id) {
    bool clicked = false;
    EnumWindows((hwnd, state) => {
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pid != child) return true;
      var text = new StringBuilder(2048);
      GetClassName(hwnd, text, text.Capacity);
      if (text.ToString() != "#32770") return true;
      GetDlgItemText(hwnd, 65535, text, text.Capacity);
      if (!text.ToString().Contains(needle) || !text.ToString().Contains(path)) return true;
      IntPtr button = GetDlgItem(hwnd, id);
      if (button != IntPtr.Zero) clicked = PostMessage(button, 0x00F5, IntPtr.Zero, IntPtr.Zero);
      return !clicked;
    }, IntPtr.Zero);
    return clicked;
  }
}
'@
function Invoke-TestChoice([string]$Prompt, [int]$Button) {
    $end = [datetime]::UtcNow.AddSeconds(33)
    do {
        if ($child.HasExited) { throw "Fixture stopped before $Prompt" }
        if ([TestDialog]::Click($ChildId, $Prompt, (Join-Path $folder.FullName '测试 Roost'), $Button)) {
            Write-Output "clicked $Button"
            return
        }
        Start-Sleep -Milliseconds 100
    } while ([datetime]::UtcNow -lt $end)
    throw "No fixture prompt for $Prompt"
}
$copy = (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../upstream/deepseek-harness/apps/desktop/installer/locales/zh_CN.json') | ConvertFrom-Json).strings
$prompt = if ($Operation -eq 'install') { $copy.INSTALLER_CLOSE_INSTALL } else { $copy.INSTALLER_CLOSE_UNINSTALL }
Invoke-TestChoice $prompt $(if ($Decision -eq 'cancel') {2} else {1})
if ($Decision -in @('veto','retry')) {
    Invoke-TestChoice $copy.INSTALLER_CLOSE_RETRY $(if ($Decision -eq 'retry') {4} else {2})
}
