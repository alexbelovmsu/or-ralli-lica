@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Нужен Node.js. Откроется сайт: скачайте версию LTS, установите и запустите этот файл снова.
  start https://nodejs.org/
  pause
  exit /b
)
if not exist node_modules call npm install
node server.js
pause
