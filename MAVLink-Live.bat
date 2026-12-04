@echo off
rem Starts the UDP bridge + local web server and opens MAVLink Live in the browser.
cd /d "%~dp0"
rem Close a previous bridge that is still holding the port
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'python*' -and $_.CommandLine -match 'udp2ws' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>nul
where py >nul 2>nul && (py scripts\udp2ws.py --open) || (python scripts\udp2ws.py --open)
pause
