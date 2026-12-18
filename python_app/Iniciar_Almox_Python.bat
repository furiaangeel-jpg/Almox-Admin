@echo off
setlocal
chcp 65001 >nul

if exist "%~dp0AlmoxAdmin.exe" (
    start "" "%~dp0AlmoxAdmin.exe"
    exit /b 0
)
if exist "%~dp0..\AlmoxAdmin.exe" (
    start "" "%~dp0..\AlmoxAdmin.exe"
    exit /b 0
)

echo.
echo ALMOX-ADMIN - INICIALIZADOR
echo.
echo O executavel AlmoxAdmin.exe nao esta nesta pasta.
echo Baixe o executavel Windows na secao Releases:
echo https://github.com/furiaangeel-jpg/Almox-Admin/releases
echo.
echo Esta versao executavel ja inclui Python e nao exige instalacao.
echo O arquivo .bat e apenas um atalho para o executavel.
pause
endlocal
