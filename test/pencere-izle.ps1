# Süre boyunca ekranda yeni konsol penceresi çıkıyor mu bakar; hiçbir pencereye dokunmaz.
# -Kok: yalnızca bu sürecin başlattığı programların penceresi sayılır; bilgisayardaki başka işler karışmaz.
param([int]$Saniye = 12, [string]$Cikti, [int]$Kok = 0)
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Pen {
  delegate bool F(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  public static int Sahip(string h) { uint p; GetWindowThreadProcessId(new IntPtr(long.Parse(h)), out p); return (int)p; }
  public static List<string> Al() { var o = new List<string>(); EnumWindows((h, l) => { if (IsWindowVisible(h)) { var c = new StringBuilder(200); GetClassName(h, c, 200); var k = c.ToString(); if (k == "ConsoleWindowClass" || k == "CASCADIA_HOSTING_WINDOW_CLASS") { var t = new StringBuilder(300); GetWindowText(h, t, 300); o.Add(h + " " + k + " " + t); } } return true; }, IntPtr.Zero); return o; }
}
"@
function Test-Bizim([string]$Pencere, [string]$Baslik) {
  if (-not $Kok) { return $true }
  $ust = @{}; Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId | ForEach-Object { $ust[[int]$_.ProcessId] = [int]$_.ParentProcessId }
  $no = [Pen]::Sahip($Pencere)
  # Süreç çoktan kapandıysa başlığındaki program adına bakılır.
  if (-not $ust.ContainsKey($no)) { return $Baslik -match '(?i)(node|cmd|java|git|powershell|conhost|code|kurum|mvn|driver)' }
  for ($i = 0; $i -lt 30 -and $ust.ContainsKey($no); $i++) { if ($no -eq $Kok) { return $true }; $no = $ust[$no] }
  return $false
}
$once = @{}; [Pen]::Al() | ForEach-Object { $once[$_.Split(' ')[0]] = 1 }
"hazir, onceden acik: $($once.Count)" | Out-File $Cikti -Encoding utf8
$son = (Get-Date).AddSeconds($Saniye)
while ((Get-Date) -lt $son) { foreach ($p in [Pen]::Al()) { $id = $p.Split(' ')[0]; if (-not $once[$id]) { $once[$id] = 1; "$(if (Test-Bizim $id $p) { 'YENI' } else { 'baska program:' }) $(Get-Date -Format HH:mm:ss.fff) $p" | Out-File $Cikti -Append -Encoding utf8 } }; Start-Sleep -Milliseconds 40 }
"bitti" | Out-File $Cikti -Append -Encoding utf8
