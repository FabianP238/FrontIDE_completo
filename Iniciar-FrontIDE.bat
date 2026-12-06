@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo No se encontro Node.js. Instalalo desde https://nodejs.org/ y vuelve a intentarlo.
  pause
  exit /b 1
)

if not exist "mi-proyecto" mkdir "mi-proyecto"

if not exist "bridge\node_modules" (
  echo Instalando dependencias del terminal...
  pushd bridge
  call npm install
  popd
)

echo Iniciando FrontIDE y terminal local...
echo Se abrira el navegador automaticamente con el token de conexion.
start "" cmd /k "node bridge\frontide-bridge.js mi-proyecto"

endlocal
