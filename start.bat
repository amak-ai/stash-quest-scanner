@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is missing. Install it from https://nodejs.org and run this again. & pause & exit /b 1)
node -e "process.exit(+process.versions.node.split('.')[0] < 20 ? 1 : 0)" || (echo This needs Node.js 20 or newer. Update it from https://nodejs.org and run this again. & pause & exit /b 1)
call npm install --no-audit --no-fund || (pause & exit /b 1)
node scripts\build-data.mjs --if-needed || (pause & exit /b 1)
node scripts\serve.mjs --open
pause
