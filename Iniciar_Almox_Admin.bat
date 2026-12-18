@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Almox-Admin - Inicializador

set "APP_DIR=%~dp0"
set "PYTHON="

REM Procura o launcher Python e valida a versao e o Tkinter.
set "CANDIDATE=py -3"
call :TEST_PYTHON

REM Procura o comando python no PATH, ignorando o alias da Microsoft Store.
if not defined PYTHON (
  set "CANDIDATE=python"
  call :TEST_PYTHON
)

REM Procura instalacoes comuns do Python para o usuario e para o computador.
if not defined PYTHON if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
  set "CANDIDATE="%LOCALAPPDATA%\Programs\Python\Python312\python.exe""
  call :TEST_PYTHON
)
if not defined PYTHON if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" (
  set "CANDIDATE="%LOCALAPPDATA%\Programs\Python\Python311\python.exe""
  call :TEST_PYTHON
)
if not defined PYTHON if exist "%ProgramFiles%\Python312\python.exe" (
  set "CANDIDATE="%ProgramFiles%\Python312\python.exe""
  call :TEST_PYTHON
)
if not defined PYTHON if exist "C:\Python312\python.exe" (
  set "CANDIDATE="C:\Python312\python.exe""
  call :TEST_PYTHON
)

REM Se nao encontrar, tenta instalar a distribuicao oficial pelo WinGet.
if not defined PYTHON (
  echo Python 3.10+ nao encontrado. Tentando instalar Python 3.12...
  where winget >nul 2>nul
  if errorlevel 1 goto MANUAL_INSTALL
  winget install --id Python.Python.3.12 --exact --scope user --silent --accept-package-agreements --accept-source-agreements
  if errorlevel 1 goto MANUAL_INSTALL

  set "CANDIDATE="py -3""
  call :TEST_PYTHON
  if not defined PYTHON if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
    set "CANDIDATE="%LOCALAPPDATA%\Programs\Python\Python312\python.exe""
    call :TEST_PYTHON
  )
)
if not defined PYTHON goto MANUAL_INSTALL

echo.
echo Iniciando Almox-Admin...
cd /d "%APP_DIR%"
%PYTHON% "%APP_DIR%python_app\desktop.py"
if errorlevel 1 (
  echo.
  echo O Almox-Admin encontrou um erro ao iniciar.
  echo Verifique a instalacao do Python e tente novamente.
  pause
)
exit /b

:TEST_PYTHON
% CANDIDATE% -c "import sys, tkinter; raise SystemExit(0 if sys.version_info >= (3,10) else 1)" >nul 2>nul
if not errorlevel 1 set "PYTHON=%CANDIDATE%"
exit /b

:MANUAL_INSTALL
echo.
echo Nao foi possivel localizar um Python 3.10+ funcional com Tkinter.
echo Instale o Python 3.12 pelo site oficial:
echo https://www.python.org/downloads/windows/
echo Durante a instalacao, marque "Add python.exe to PATH".
echo Depois feche esta janela e execute Iniciar_Almox_Admin.bat novamente.
echo.
pause
exit /b 1
