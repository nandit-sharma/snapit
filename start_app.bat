@echo off
setlocal enabledelayedexpansion
echo ==============================================
echo        Starting SnapIT Campus System
echo ==============================================
echo Detecting active local IPv4 address...

set "SNAPIT_WIFI_IP="
for /f "usebackq delims=" %%a in (`powershell -NoProfile -Command "Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.IPv4Address -and $_.IPv4Address.IPAddress -notlike '169.254.*' } | Select-Object -First 1 -ExpandProperty IPv4Address | Select-Object -First 1 -ExpandProperty IPAddress"`) do (
    set "SNAPIT_WIFI_IP=%%a"
)

if not defined SNAPIT_WIFI_IP (
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4 Address" ^| findstr /v "169.254."') do (
    for /f "tokens=1" %%b in ("%%a") do (
        if not defined SNAPIT_WIFI_IP (
            set "SNAPIT_WIFI_IP=%%b"
        )
    )
)
)

if not defined SNAPIT_WIFI_IP (
    echo WARNING: No active IPv4 address found. Falling back to localhost.
    set "SNAPIT_WIFI_IP=127.0.0.1"
)

echo Detected Host IP: %SNAPIT_WIFI_IP%
set "EXPO_PUBLIC_API_URL=http://%SNAPIT_WIFI_IP%:8000"
echo Backend URL: %EXPO_PUBLIC_API_URL%

:: Update frontend/.env EXPO_PUBLIC_API_URL
if exist "frontend\.env" (
    powershell -NoProfile -Command "(Get-Content frontend\.env) -replace '^EXPO_PUBLIC_API_URL=.*', 'EXPO_PUBLIC_API_URL=%EXPO_PUBLIC_API_URL%' | Set-Content frontend\.env"
)

echo Checking if backend is running on port 8000...
curl.exe --noproxy "*" --max-time 2 -fsS http://%SNAPIT_WIFI_IP%:8000/ >nul 2>&1
if errorlevel 1 (
    echo Launching Backend FastAPI Server in new window...
    start "SnapIT Backend (Port 8000)" cmd /k "cd /d "%~dp0backend" && python run.py"
    timeout /t 3 /nobreak >nul
) else (
    echo Reusing already running backend on port 8000.
)

echo Launching Frontend Expo Server in new window...
start "SnapIT Frontend (Expo)" cmd /k "cd /d "%~dp0frontend" && npx expo start -c"

echo.
echo ==============================================
echo SnapIT is starting up!
echo 1. Ensure your phone is connected to the same Wi-Fi/Hotspot (%SNAPIT_WIFI_IP%).
echo 2. Scan the Expo QR code using the Expo Go app.
echo ==============================================
pause
