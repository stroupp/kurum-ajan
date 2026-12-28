# Süre boyunca ekranda yeni konsol penceresi çıkıyor mu bakar; hiçbir pencereye dokunmaz.
param([int]$Saniye = 12, [string]$Cikti)
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Pen {
  delegate bool F(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static List<string> Al() { var o = new List<string>(); EnumWindows((h, l) => { if (IsWindowVisible(h)) { var c = new StringBuilder(200); GetClassName(h, c, 200); var k = c.ToString(); if (k == "ConsoleWindowClass" || k == "CASCADIA_HOSTING_WINDOW_CLASS") { var t = new StringBuilder(300); GetWindowText(h, t, 300); o.Add(h + " " + k + " " + t); } } return true; }, IntPtr.Zero); return o; }
}
"@
$once = @{}; [Pen]::Al() | ForEach-Object { $once[$_.Split(' ')[0]] = 1 }
"hazir, onceden acik: $($once.Count)" | Out-File $Cikti -Encoding utf8
$son = (Get-Date).AddSeconds($Saniye)
while ((Get-Date) -lt $son) { foreach ($p in [Pen]::Al()) { $id = $p.Split(' ')[0]; if (-not $once[$id]) { $once[$id] = 1; "YENI $(Get-Date -Format HH:mm:ss.fff) $p" | Out-File $Cikti -Append -Encoding utf8 } }; Start-Sleep -Milliseconds 40 }
"bitti" | Out-File $Cikti -Append -Encoding utf8
