@echo off
rem Kurum Ajan'i tek .exe olarak derler. Yalnizca gelistirme bilgisayarinda gerekir (internet: ilk derlemede ripgrep iner).
setlocal
cd /d "%~dp0kaynak\packages\cli"
set "PATH=%~dp0tools\node_modules\bun\bin;%PATH%"
set OPENCODE_CHANNEL=kurum
set OPENCODE_VERSION=2.6.6-kurum.11
bun run script/build.ts --single --skip-install || exit /b 1
if not exist "%~dp0paket" mkdir "%~dp0paket"
copy /y dist\cli-windows-x64\bin\opencode.exe "%~dp0paket\kurum-ajan.exe" >nul || exit /b 1
echo Hazir: %~dp0paket\kurum-ajan.exe
