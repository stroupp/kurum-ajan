# Paketteki exe'nin ve başlattığı Java'nın bilgisayar dışına açtığı bağlantıları kaydeder.
param([int]$Saniye = 45)
$son = (Get-Date).AddSeconds($Saniye); $dis = @{}; $gorulen = @{}; $tur = 0
while ((Get-Date) -lt $son) {
  $surec = @{}
  Get-CimInstance Win32_Process -Filter "name='kurum-ajan.exe' or name='java.exe'" | Where-Object { $_.CommandLine -match 'KurumAjan' } | ForEach-Object { $surec[[int]$_.ProcessId] = $_.Name; $gorulen[$_.Name] = 1 }
  Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $surec.ContainsKey([int]$_.OwningProcess) -and $_.RemoteAddress -notmatch '^(127\.|::1$|0\.0\.0\.0$|::$)' } | ForEach-Object { $dis["$($surec[[int]$_.OwningProcess]) $($_.RemoteAddress):$($_.RemotePort)"] = 1 }
  $tur++
}
"tur: $tur"; "izlenen: $($gorulen.Keys -join ', ')"; "dis baglanti: $(if ($dis.Count) { $dis.Keys -join '; ' } else { 'YOK' })"
