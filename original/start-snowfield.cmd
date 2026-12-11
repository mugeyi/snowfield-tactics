@echo off
setlocal
cd /d "%~dp0"

powershell -NoProfile -Command "$health = $null; try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:4173/api/health' -TimeoutSec 2 } catch {}; if ($health.ok -and $health.service -eq 'snowfield-command-bridge') { Start-Process 'http://127.0.0.1:4173/'; exit 0 }; exit 1"
if not errorlevel 1 (
  echo Snowfield is already running. Opened http://127.0.0.1:4173/
  exit /b 0
)

set SNOWFIELD_OPEN_BROWSER=1
node server.mjs
if errorlevel 1 (
  echo.
  echo Snowfield failed to start. Check Node.js and whether port 4173 is available.
  pause
)
