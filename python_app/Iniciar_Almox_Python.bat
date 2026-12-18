@echo off
setlocal
chcp 65001 >nul
set PYTHONUTF8=1
cd /d "%~dp0.."

echo.
echo ================================================
echo    ALMOX-ADMIN - VERSAO PYTHON / SQLITE
echo ================================================
echo.

where py >nul 2>nul
if %errorlevel%==0 (
    py -3 python_app\server.py
    if not errorlevel 1 goto :end
)

where python >nul 2>nul
if %errorlevel%==0 (
    python python_app\server.py
    if not errorlevel 1 goto :end
)

echo.
echo Python 3 nao foi encontrado neste computador.
echo Instale Python 3.10 ou superior e marque "Add Python to PATH".
echo Nenhum dado foi apagado ou alterado.
pause

:end
endlocal
