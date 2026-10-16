@echo off
chcp 65001 >nul
title POS Buddy Pocket - NO CERRAR ESTA VENTANA
rem Version instalada: el programa vive en Archivos de programa y los datos en ProgramData,
rem asi desinstalar o actualizar nunca borra el menu ni las ventas.
set "POS_DATA_DIR=%ProgramData%\POS Buddy Pocket\data"
"%~dp0node\node.exe" "%~dp0server\index.mjs" --open
echo.
echo   El servidor se detuvo. Vuelve a abrir POS Buddy Pocket (icono del Escritorio) para seguir vendiendo.
pause
