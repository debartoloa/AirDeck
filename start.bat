@echo off
setlocal
set "PORT=8080"
set "URL=http://localhost:%PORT%/"

echo.
echo ==========================================
echo   AirDeck v0.4.2 - Server Locale (Windows)
echo ==========================================
echo.
echo Directory: %~dp0
echo URL:       %URL%
echo.

where python >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    set "CMD=python -m http.server %PORT%"
    goto :ask_open
)

where py >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    set "CMD=py -m http.server %PORT%"
    goto :ask_open
)

echo [ERRORE] Python non trovato nel PATH. Installa Python 3 o usa un server statico su %URL%.
pause
exit /b 1

:ask_open
set /p "OPEN_BROWSER=Vuoi aprire AirDeck nel browser predefinito? (S/N) [S]: "
if /i "%OPEN_BROWSER%"=="" set "OPEN_BROWSER=S"
if /i "%OPEN_BROWSER%"=="S" start "" "%URL%"
if /i "%OPEN_BROWSER%"=="Y" start "" "%URL%"

echo Avvio server HTTP locale su %URL% (premi Ctrl+C per fermare)...
echo.
cd /d "%~dp0"
%CMD%
