@echo off
rem npm paketini (kurum-ajan.tgz) olusturur. Sunucu VS Code eklentisiyle aynidir: once eklenti\paketle.cmd calistirilir.
setlocal
cd /d "%~dp0"
if not exist ..\eklenti\sunucu\opencode.mjs echo Once eklenti\paketle.cmd calistirin. & exit /b 1
robocopy ..\eklenti\sunucu sunucu /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 exit /b 1
copy /y ..\LICENSE LICENSE >nul || exit /b 1
copy /y ..\paket\UCUNCU-TARAF-LISANSLARI.txt . >nul || exit /b 1
del /q *.tgz 2>nul
call npm pack --silent || exit /b 1
ren kurum-ajan-*.tgz kurum-ajan.tgz || exit /b 1
echo Hazir: %~dp0kurum-ajan.tgz
