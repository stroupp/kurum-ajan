@echo off
rem VS Code eklentisini derler ve .vsix dosyasi olarak paketler. Gelistirme bilgisayarinda, once README.md icindeki "bun install" adimi.
setlocal
set "PATH=%~dp0..\tools\node_modules\bun\bin;%PATH%"
set OPENCODE_CHANNEL=kurum
set OPENCODE_VERSION=2.6.6-kurum.10
set KURUM_OKUNUR=1
cd /d "%~dp0..\kaynak\packages\cli"
bun run script/build-eklenti.ts "%~dp0sunucu" || exit /b 1
cd /d "%~dp0"
call npx --yes @vscode/vsce package --no-dependencies --out kurum-ajan.vsix || exit /b 1
