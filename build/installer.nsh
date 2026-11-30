; Extra uninstall steps (electron-builder includes this file in the NSIS installer).
; The program itself is always removed. Personal data is only deleted when the user says yes,
; and never during an update (the old version is uninstalled silently then).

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
