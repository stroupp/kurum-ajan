@echo off
rem Runs the Cucumber/Selenide suite. Extra arguments go to Maven, e.g. run-tests.cmd -Dui.version=v2
rem Never pass an argument containing /? : cmd treats it as a help request and nothing runs.
rem Machine settings come from heal.env (see heal.env.example); variables already set in the environment win.
setlocal
cd /d "%~dp0"
if exist heal.env for /f "usebackq eol=# tokens=1,* delims==" %%A in ("heal.env") do if not defined %%A set "%%A=%%B"

if defined HEAL_JAVA_HOME set "JAVA_HOME=%HEAL_JAVA_HOME%"
set "MVN=mvn"
if exist "%~dp0mvnw.cmd" set "MVN=%~dp0mvnw.cmd"
if defined HEAL_MVN set "MVN=%HEAL_MVN%"
set EXTRA=
if defined HEAL_MAVEN_SETTINGS set EXTRA=%EXTRA% -s "%HEAL_MAVEN_SETTINGS%"
if defined HEAL_CHROMEDRIVER set EXTRA=%EXTRA% "-Dwebdriver.chrome.driver=%HEAL_CHROMEDRIVER%"
if defined HEAL_EDGEDRIVER set EXTRA=%EXTRA% "-Dwebdriver.edge.driver=%HEAL_EDGEDRIVER%"

call "%MVN%" -q -B test %EXTRA% %*
exit /b %ERRORLEVEL%
