@echo off
rem Cursor Buddy one-click launcher.
rem   Start-Buddy.cmd           check Node, deps, Codex CLI and ChatGPT sign-in, fix what it can, then launch
rem   Start-Buddy.cmd --check   only report PASS/FAIL per check (no prompts, installs or launch); exit 0 or 1
setlocal
cd /d "%~dp0"
set "CHECK=0"
if /i "%~1"=="--check" set "CHECK=1"
set "FAILED=0"

rem ---- (a) Node 22+ ----
set "NODEMAJOR=0"
where node >nul 2>nul && for /f %%v in ('node -p "process.versions.node.split('.')[0]"') do set "NODEMAJOR=%%v"
if %NODEMAJOR% GEQ 22 (echo PASS node: Node %NODEMAJOR% found) else goto :nonode

rem ---- (b) npm dependencies: missing, or package-lock.json newer than the installed tree ----
set "DEPS=ok"
if not exist "node_modules\" set "DEPS=missing"
if "%DEPS%"=="ok" powershell -NoProfile -Command "if ((Get-Item package-lock.json).LastWriteTime -gt (Get-Item node_modules\.package-lock.json -ErrorAction SilentlyContinue).LastWriteTime) { exit 1 }" || set "DEPS=stale"
if "%DEPS%"=="ok" (echo PASS deps: node_modules is up to date) else if "%CHECK%"=="1" (
  echo FAIL deps: node_modules is %DEPS%, run npm install
  set "FAILED=1"
) else (
  echo deps: node_modules is %DEPS%, running npm install...
  call npm install || (echo npm install failed. & pause & exit /b 1)
)

rem ---- (b2) Electron binary: npm install does not fetch it, the first run of electron does ----
if not exist "node_modules\electron\" goto :electrondone
if exist "node_modules\electron\dist\electron.exe" (echo PASS electron: Electron binary found) else if "%CHECK%"=="1" (
  echo FAIL electron: Electron binary not downloaded, run node node_modules\electron\install.js
  set "FAILED=1"
) else (
  echo electron: downloading the Electron binary, about 100 MB, once...
  call node node_modules\electron\install.js || (echo Electron download failed. & pause & exit /b 1)
)
:electrondone

rem ---- (c) Codex CLI ----
set "CODEX="
where codex >nul 2>nul && set "CODEX=codex"
if not defined CODEX if exist "%APPDATA%\npm\codex.cmd" set "CODEX=%APPDATA%\npm\codex.cmd"
if not defined CODEX if exist "%LOCALAPPDATA%\cursor-buddy\codex\current.json" (
  for /f "usebackq delims=" %%p in (`node -e "const c=require('./src/codex-setup');console.log(c.localCodex()||'')"`) do if exist "%%p" set "CODEX=%%p"
)
if defined CODEX (echo PASS codex: Codex CLI found) else if "%CHECK%"=="1" (
  echo FAIL codex: Codex CLI not found, run npm i -g @openai/codex
  set "FAILED=1"
  goto :done
) else (
  echo codex: the Codex CLI is not installed.
  choice /c YN /m "Install the Codex CLI now?"
  if errorlevel 2 (echo Buddy needs the Codex CLI: npm i -g @openai/codex & pause & exit /b 1)
  call npm i -g @openai/codex || (echo Install failed. & pause & exit /b 1)
  rem npm's global bin is %APPDATA%\npm, or the Node folder under nvm
  set "CODEX=%APPDATA%\npm\codex.cmd"
  where codex >nul 2>nul && set "CODEX=codex"
)

rem ---- (d) Signed in with ChatGPT (never the API-key login) ----
call "%CODEX%" login status 2>&1 | findstr /i chatgpt >nul
if not errorlevel 1 (echo PASS signed-in: Codex is signed in with ChatGPT) else if "%CHECK%"=="1" (
  echo FAIL signed-in: run codex login and choose Sign in with ChatGPT
  set "FAILED=1"
) else (
  echo signed-in: Codex is not signed in with ChatGPT.
  choice /c YN /m "Sign in with ChatGPT now?"
  if errorlevel 2 (echo Buddy needs a ChatGPT sign-in: codex login & pause & exit /b 1)
  call "%CODEX%" login
)

:done
if "%CHECK%"=="1" exit /b %FAILED%

rem ---- (e) Launch detached so this console can close ----
if not exist "node_modules\electron\dist\electron.exe" (echo Electron is missing, run npm install and try again. & pause & exit /b 1)
start "" "node_modules\electron\dist\electron.exe" .
echo Buddy is starting — look for Buddy by your cursor (hold Ctrl+Alt to talk) and the tray icon.
exit /b 0

:nonode
if "%CHECK%"=="1" (
  echo FAIL node: Node 22+ not found
  echo FAIL deps: skipped, needs Node
  echo FAIL electron: skipped, needs Node
  echo FAIL codex: skipped, needs Node
  echo FAIL signed-in: skipped, needs Node
  exit /b 1
)
echo Install Node 22+: winget install OpenJS.NodeJS.LTS (or https://nodejs.org)
pause
exit /b 1
