; Extra installer and uninstaller steps (electron-builder includes this file in the NSIS installer).

; ---------- Installing over an older version ----------
; electron-builder first runs the old version's own uninstaller. If that fails (missing, damaged or blocked
; uninstaller, files still in use), the stock installer gives up with "uninstall failed". Instead, close any
; copy that is still running, remove the old program files by hand and carry on installing.
; Only the app's own files are deleted (never the folder recursively), so a custom install folder that holds
; other things is safe. Projects, settings and models live elsewhere and are not touched.

!macro mpRemoveAppFiles DIR
  ${if} ${FileExists} "${DIR}\${APP_EXECUTABLE_FILENAME}"
    DetailPrint "Removing the old version from ${DIR}"
    Delete /REBOOTOK "${DIR}\${APP_EXECUTABLE_FILENAME}"
    Delete /REBOOTOK "${DIR}\Uninstall ${PRODUCT_FILENAME}.exe"
    Delete /REBOOTOK "${DIR}\*.dll"
    Delete /REBOOTOK "${DIR}\*.pak"
    Delete /REBOOTOK "${DIR}\*.bin"
    Delete /REBOOTOK "${DIR}\icudtl.dat"
    Delete /REBOOTOK "${DIR}\vk_swiftshader_icd.json"
    Delete /REBOOTOK "${DIR}\LICENSE.electron.txt"
    Delete /REBOOTOK "${DIR}\LICENSES.chromium.html"
    Delete /REBOOTOK "${DIR}\uninstallerIcon.ico"
    RMDir /r /REBOOTOK "${DIR}\locales"
    RMDir /r /REBOOTOK "${DIR}\resources"
    RMDir /r /REBOOTOK "${DIR}\swiftshader"
    ; Only if nothing else is left in it.
    RMDir "${DIR}"
  ${endIf}
!macroend

!macro mpForceRemoveOld
  DetailPrint "The old version's uninstaller did not finish. Removing it by hand."
  ; Anything still running from the old copy (including a portable copy) would keep its files locked.
  nsExec::Exec `taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"`
  Pop $R9
  Sleep 1500
  ReadRegStr $R8 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} $R8 != ""
  ${andIf} $R8 != $INSTDIR
    !insertmacro mpRemoveAppFiles "$R8"
  ${endIf}
  !insertmacro mpRemoveAppFiles "$INSTDIR"
!macroend

; $R0 is the old uninstaller's exit code; the error flag is set when it could not be started at all.
!macro customUnInstallCheck
  ${if} ${Errors}
  ${orIf} $R0 != 0
    !insertmacro mpForceRemoveOld
  ${endIf}
  ClearErrors
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro customUnInstallCheck
!macroend

; ---------- Uninstalling ----------
; The program itself is always removed. Personal data is only deleted when the user says yes,
; and never during an update (the old version is uninstalled silently then; silent answers are No).

!macro customUnInstall
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    MessageBox MB_YESNO|MB_ICONQUESTION "Also delete MangaPreservator's settings, saved API keys and downloaded AI models?$\r$\n$\r$\n(Choose No if you plan to install it again.)" /SD IDNO IDNO mp_keep_data
      RMDir /r "$APPDATA\MangaPreservator"
      RMDir /r "$LOCALAPPDATA\manga-preservator-updater"
    mp_keep_data:
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Also delete ALL your projects in Documents\MangaPreservator?$\r$\n$\r$\nThis removes every page, cleaning and translation you made, and cannot be undone." /SD IDNO IDNO mp_keep_projects
      RMDir /r "$DOCUMENTS\MangaPreservator"
    mp_keep_projects:
  ${endIf}
!macroend
