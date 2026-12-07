@echo off
cd /d "%~dp0"
echo.
echo   Mingchuang Xuecang - starting local server...
echo   Open http://127.0.0.1:4310 in your browser.
echo.
node --watch server/server.js
pause
