@echo off
setlocal
chcp 65001 >nul
node.exe "%~dp0browse.mjs"
if errorlevel 1 pause
endlocal
