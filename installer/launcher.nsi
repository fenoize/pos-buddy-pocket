; "POS Buddy Pocket.exe": lo que abre el ícono del Escritorio en la versión instalada.
; Inicia el servidor oculto (sin ventana negra) y abre el navegador. Si ya está funcionando, solo abre el navegador.
; Con /detener cierra el servidor (acceso "Cerrar POS Buddy Pocket" del menú Inicio).
;   makensis -INPUTCHARSET UTF8 -DVERSION=1.3.1 -DICON=<icon.ico> -DOUTFILE=<exe> launcher.nsi

Unicode true
ManifestDPIAware true
RequestExecutionLevel user
SilentInstall silent
SetCompressor /SOLID lzma

!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define APPNAME "POS Buddy Pocket"
!define PORT 3000
; Hay servidor si alguien escucha en el puerto: sirve también para la versión zip antigua.
!define PS_RUNNING 'powershell -NoProfile -NonInteractive -Command "if (Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"'
!define PS_STOP 'powershell -NoProfile -NonInteractive -Command "Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $$_.OwningProcess -Force }"'

Name "${APPNAME}"
Caption "${APPNAME}"
OutFile "${OUTFILE}"
Icon "${ICON}"
BrandingText "${APPNAME} v${VERSION} · diegoulloa.cl"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1034 "ProductName" "${APPNAME}"
VIAddVersionKey /LANG=1034 "FileDescription" "${APPNAME}"
VIAddVersionKey /LANG=1034 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1034 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1034 "CompanyName" "diegoulloa.cl"
VIAddVersionKey /LANG=1034 "LegalCopyright" "diegoulloa.cl"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\Spanish.nlf"

Var Data

Section
  ReadEnvStr $Data "ProgramData"
  ${If} $Data == ""
    StrCpy $Data "C:\ProgramData"
  ${EndIf}
  StrCpy $Data "$Data\${APPNAME}\data"

  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/detener" $R1
  ${IfNot} ${Errors}
    Call Stop
    Quit
  ${EndIf}

  nsExec::Exec '${PS_RUNNING}'
  Pop $0
  ${If} $0 == 0
    ExecShell "open" "http://localhost:${PORT}"
    Quit
  ${EndIf}

  CreateDirectory "$Data"
  Delete "$Data\servidor.listo"
  ExecShell "open" "$EXEDIR\node\node.exe" '"$EXEDIR\server\index.mjs" --data "$Data" --log "$Data\servidor.log" --open' SW_HIDE

  ; Esperar hasta 20 s a que el servidor avise que partió (él mismo abre el navegador).
  StrCpy $1 0
  ${DoWhile} $1 < 40
    IfFileExists "$Data\servidor.listo" started
    Sleep 500
    IntOp $1 $1 + 1
  ${Loop}
  MessageBox MB_ICONEXCLAMATION "No se pudo iniciar ${APPNAME}.$\r$\n$\r$\nReinicia el computador y vuelve a intentarlo. Si sigue pasando, envía a soporte el archivo servidor.log que está en:$\r$\n$Data"
  Quit
  started:
SectionEnd

Function Stop
  nsExec::Exec '${PS_RUNNING}'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONINFORMATION "${APPNAME} no estaba abierto."
    Return
  ${EndIf}
  MessageBox MB_YESNO|MB_ICONQUESTION "¿Cerrar ${APPNAME}?$\r$\n$\r$\nLas ventas ya están guardadas, pero las cajas no podrán vender hasta que lo vuelvas a abrir." IDYES +2
  Return
  nsExec::Exec '${PS_STOP}'
  Delete "$Data\servidor.listo"
  MessageBox MB_ICONINFORMATION "${APPNAME} se cerró."
FunctionEnd
