@echo off
setlocal
chcp 65001 >nul
if not "%~1"=="" (
  node.exe "%~dp0browse.mjs" --root "%~f1"
  pause
  exit /b
)
node.exe "%~dp0browse.mjs"
if errorlevel 1 pause
endlocal
