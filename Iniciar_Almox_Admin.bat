@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Almox-Admin - Inicializador

set "APP_DIR=%~dp0"
set "PYTHON="

REM 1) Procura um Python 3.10+ ja instalado
where py >nul 2>nul
if not errorlevel 1 (
  py -3 --version >nul 2>nul
  if not errorlevel 1 set "PYTHON=py -3"
)
if not defined PYTHON (
  where python >nul 2>nul
  if not errorlevel 1 (
    python --version 2>&1 | findstr /R "Python 3\.1[0-9] Python 3\.[2-9][0-9]" >nul
    if not errorlevel 1 set "PYTHON=python"
  )
)

REM 2) Se nao existir, tenta instalar Python oficial por usuario via WinGet
if not defined PYTHON (
  echo Python nao encontrado. Tentando instalar Python 3.12 pelo WinGet...
  where winget >nul 2>nul
  if errorlevel 1 goto MANUAL_INSTALL
  winget install --id Python.Python.3.12 --exact --scope user --silent --accept-package-agreements --accept-source-agreements
  if errorlevel 1 goto MANUAL_INSTALL
  if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PYTHON=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
  if not defined PYTHON (
    where py >nul 2>nul
    if not errorlevel 1 set "PYTHON=py -3"
  )
)
if not defined PYTHON goto MANUAL_INSTALL

echo.
echo Iniciando Almox-Admin...
cd /d "%APP_DIR%"
%PYTHON% "%APP_DIR%python_app\desktop.py"
if errorlevel 1 (
  echo.
  echo O inicializador encontrou um erro. Confira se Python 3.10+ esta instalado.
  pause
)
exit /b

:MANUAL_INSTALL
echo.
echo Nao foi possivel localizar ou instalar Python automaticamente.
echo Abra o instalador oficial:
echo https://www.python.org/downloads/windows/
echo Marque "Add python.exe to PATH" durante a instalacao.
echo Depois execute este arquivo novamente.
pause
exit /b 1
