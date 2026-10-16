@echo off
chcp 65001 >nul
title POS Buddy Pocket - Permitir conexiones de otras cajas
net session >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Este archivo necesita permisos de administrador.
  echo   Cierra esta ventana, haz clic derecho sobre el archivo y elige "Ejecutar como administrador".
  echo.
  pause
  exit /b 1
)
netsh advfirewall firewall delete rule name="POS Buddy Pocket" >nul 2>nul
netsh advfirewall firewall add rule name="POS Buddy Pocket" dir=in action=allow protocol=TCP localport=3000 profile=any
if errorlevel 1 (
  echo.
  echo   No se pudo crear la regla del firewall.
) else (
  echo.
  echo   Listo. Los celulares conectados al WiFi del food truck ya pueden entrar como caja.
)
echo.
pause
