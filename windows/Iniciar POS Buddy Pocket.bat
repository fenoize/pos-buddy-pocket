@echo off
chcp 65001 >nul
title POS Buddy Pocket - NO CERRAR ESTA VENTANA
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Falta instalar Node.js.
  echo   Descargalo desde https://nodejs.org ^(version LTS^), instalalo y vuelve a abrir este archivo.
  echo.
  pause
  exit /b 1
)
node server\index.mjs --open
echo.
echo   El servidor se detuvo. Vuelve a abrir este archivo para seguir vendiendo.
pause
