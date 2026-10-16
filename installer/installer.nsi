; Instalador de POS Buddy Pocket para Windows (NSIS 3). Lo arma scripts/release.mjs:
;   makensis -INPUTCHARSET UTF8 -DVERSION=1.3.1 -DSRC=<carpeta preparada> -DOUTFILE=<exe> installer.nsi
; El programa va a Archivos de programa (con Node incluido) y los datos a ProgramData,
; así actualizar o desinstalar nunca borra el menú ni las ventas.

Unicode true
ManifestDPIAware true
RequestExecutionLevel admin
SetCompressor /SOLID lzma

!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define APPNAME "POS Buddy Pocket"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\POSBuddyPocket"
!define PORT 3000

Name "${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\${APPNAME}"
BrandingText "${APPNAME} v${VERSION} · diegoulloa.cl"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1034 "ProductName" "${APPNAME}"
VIAddVersionKey /LANG=1034 "FileDescription" "Instalador de ${APPNAME}"
VIAddVersionKey /LANG=1034 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1034 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1034 "CompanyName" "diegoulloa.cl"
VIAddVersionKey /LANG=1034 "LegalCopyright" "diegoulloa.cl"

Var DataRoot

!define MUI_ICON "${SRC}\icon.ico"
!define MUI_UNICON "${SRC}\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Instalar ${APPNAME} v${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Punto de venta para eventos que funciona sin Internet.$\r$\n$\r$\nSe instalará el programa (con todo lo necesario incluido), un ícono en el Escritorio y el permiso del firewall para que los celulares se conecten como caja.$\r$\n$\r$\nSi ya lo tenías instalado, se actualiza sin perder el menú, las ventas ni los ajustes."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TEXT "Listo. Abre POS Buddy Pocket con el ícono del Escritorio: funciona en segundo plano (no hay ventanas que cuidar) y se abre en el navegador.$\r$\n$\r$\nPara cerrarlo: menú Inicio → Cerrar POS Buddy Pocket.$\r$\n$\r$\nTus datos quedan guardados aparte, en:$\r$\n$DataRoot$\r$\n$\r$\nRecomendado: en Admin → Respaldo activa la copia extra a un pendrive o Google Drive."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Abrir POS Buddy Pocket ahora"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchApp
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\LEEME.txt"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Ver instrucciones"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Spanish"

; El servidor bloquea los archivos: cerrarlo (con permiso) antes de instalar o desinstalar.
!define PS_RUNNING 'powershell -NoProfile -NonInteractive -Command "if (Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"'
!define PS_STOP 'powershell -NoProfile -NonInteractive -Command "Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $$_.OwningProcess -Force }"'
!macro WaitServerClosed
  nsExec::Exec '${PS_RUNNING}'
  Pop $0
  ${If} $0 == 0
    MessageBox MB_YESNO|MB_ICONQUESTION "POS Buddy Pocket está abierto. Hay que cerrarlo para continuar.$\r$\n$\r$\nLas ventas ya están guardadas. ¿Cerrarlo ahora?" IDYES +2
    Abort
    nsExec::Exec '${PS_STOP}'
    Sleep 1500
  ${EndIf}
!macroend

!macro SetDataRoot
  ReadEnvStr $DataRoot "ProgramData"
  ${If} $DataRoot == ""
    StrCpy $DataRoot "C:\ProgramData"
  ${EndIf}
  StrCpy $DataRoot "$DataRoot\${APPNAME}"
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "POS Buddy Pocket necesita Windows de 64 bits."
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext all
  !insertmacro SetDataRoot
  !insertmacro WaitServerClosed
FunctionEnd

; Abre la app como usuario normal (no como administrador) a través del Explorador.
Function LaunchApp
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\${APPNAME}.exe"'
FunctionEnd

; Si había una versión zip (sin instalador) en el Escritorio, ofrece traer sus datos.
Function MigrateFromZip
  IfFileExists "$DataRoot\data\db.json" done
  SetShellVarContext current
  StrCpy $1 "$DESKTOP\${APPNAME}\data"
  IfFileExists "$1\db.json" found
  ; Carpeta que crea "Extraer todo": Escritorio\POS-Buddy-Pocket-v1.3.0-Windows\POS Buddy Pocket\data
  FindFirst $2 $3 "$DESKTOP\POS-Buddy-Pocket-v*"
  ${DoWhile} $3 != ""
    ${If} ${FileExists} "$DESKTOP\$3\${APPNAME}\data\db.json"
      StrCpy $1 "$DESKTOP\$3\${APPNAME}\data"
      FindClose $2
      Goto found
    ${EndIf}
    FindNext $2 $3
  ${Loop}
  FindClose $2
  SetShellVarContext all
  Goto done
  found:
  SetShellVarContext all
  MessageBox MB_YESNO|MB_ICONQUESTION "Se encontraron datos de la versión anterior (sin instalador) en:$\r$\n$1$\r$\n$\r$\n¿Copiar ese menú, ventas y ajustes a esta instalación?$\r$\n$\r$\n(La carpeta antigua no se modifica.)" IDNO done
  CopyFiles /SILENT "$1\*.*" "$DataRoot\data"
  done:
FunctionEnd

Section "Instalar"
  SetOutPath "$INSTDIR"
  ; Versión anterior del programa: se reemplaza entera (los datos están en otra carpeta).
  RMDir /r "$INSTDIR\dist"
  RMDir /r "$INSTDIR\server"
  Delete "$INSTDIR\${APPNAME}.cmd" ; la primera v1.3.1 abría con una ventana negra (.cmd)
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\Desinstalar.exe"

  ; Datos: ProgramData, con permiso de escritura para los usuarios normales (SID de "Usuarios", sirve en cualquier idioma).
  CreateDirectory "$DataRoot\data"
  Call MigrateFromZip
  nsExec::Exec 'icacls "$DataRoot" /grant *S-1-5-32-545:(OI)(CI)M /T /Q'

  ; Firewall: que los celulares y tablets puedan entrar como caja.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="${APPNAME}"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="${APPNAME}" dir=in action=allow protocol=TCP localport=${PORT} profile=any'
  nsExec::Exec 'netsh advfirewall firewall add rule name="${APPNAME}" dir=in action=allow program="$INSTDIR\node\node.exe" profile=any'

  ; Accesos directos (para todos los usuarios).
  CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${APPNAME}.exe"
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${APPNAME}.exe"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\Cerrar ${APPNAME}.lnk" "$INSTDIR\${APPNAME}.exe" "/detener"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\Carpeta de datos y respaldos.lnk" "$DataRoot\data"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\Instrucciones.lnk" "$INSTDIR\LEEME.txt"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\Desinstalar ${APPNAME}.lnk" "$INSTDIR\Desinstalar.exe"

  ; Aparece en Configuración → Aplicaciones.
  WriteRegStr HKLM "${REGKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${REGKEY}" "Publisher" "diegoulloa.cl"
  WriteRegStr HKLM "${REGKEY}" "URLInfoAbout" "https://diegoulloa.cl"
  WriteRegStr HKLM "${REGKEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKLM "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${REGKEY}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegDWORD HKLM "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKLM "${REGKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKLM "${REGKEY}" "EstimatedSize" $0
SectionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext all
  !insertmacro SetDataRoot
  !insertmacro WaitServerClosed
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'netsh advfirewall firewall delete rule name="${APPNAME}"'
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "${REGKEY}"
  MessageBox MB_ICONINFORMATION "Se desinstaló el programa.$\r$\n$\r$\nTus datos (menú, ventas, ajustes y respaldos) NO se borraron. Siguen en:$\r$\n$DataRoot$\r$\n$\r$\nSi vuelves a instalar, aparecen tal cual."
SectionEnd
