@echo off
setlocal
chcp 65001 >nul
title Almox-Admin - Inicializador

REM Encaminha para o inicializador portatil na raiz do projeto.
if exist "%~dp0..\Iniciar_Almox_Admin.bat" (
  call "%~dp0..\Iniciar_Almox_Admin.bat"
  exit /b %errorlevel%
)

echo Inicializador principal nao encontrado.
echo Baixe o projeto completo da branch python-migration-safe:
echo https://github.com/furiaangeel-jpg/Almox-Admin/archive/refs/heads/python-migration-safe.zip
pause
