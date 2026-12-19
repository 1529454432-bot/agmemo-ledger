@echo off
setlocal DisableDelayedExpansion
set "NoDefaultCurrentDirectoryInExePath=1"
chcp 65001 >nul 2>nul
node.exe -e "if (parseInt(process.versions.node,10) < 24) process.exit(1); require('node:sqlite')" >nul 2>nul
if errorlevel 1 (
  type "%~dp0docs\node-required.txt"
  pause
  exit /b 1
)
if not "%~1"=="" (
  node.exe "%~dp0browse.mjs" --root "%~f1"
  pause
  exit /b
)
node.exe "%~dp0browse.mjs"
if errorlevel 1 pause
endlocal
