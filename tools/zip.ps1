# Dağıtım zip'ini oluşturur. Yalnızca listedekiler girer; paket\veri (ayarlar, sohbetler, günlükler) hiçbir zaman girmez.
$ErrorActionPreference = "Stop"
$kok = Split-Path $PSScriptRoot
$dosyalar = "kurum-ajan.exe", "java-destegi", "OKUBENI.md", "LICENSE", "UCUNCU-TARAF-LISANSLARI.txt" | ForEach-Object { Join-Path "$kok\paket" $_ }
$dosyalar | Where-Object { -not (Test-Path $_) } | ForEach-Object { throw "Eksik: $_" }
Compress-Archive -Force -Path $dosyalar -DestinationPath "$kok\KurumAjan-tasinabilir.zip"
"Hazir: $kok\KurumAjan-tasinabilir.zip"
