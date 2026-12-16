!define ROOST_DESKTOP_MANUAL_PRODUCT 1
!define ROOST_LOGIN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define ROOST_LOGIN_NAME "com.roost.desktop"
!define ROOST_LOGIN_FLAG "--roost-login"
!ifndef BUILD_UNINSTALLER
  Var RoostPreviousDirectory
!endif
; The native cleanup helper also handles directory changes during an update.
; Do not run electron-builder's subsequent recursive directory removal.
!macro customRemoveFiles
!macroend
!include "${__FILEDIR__}\installer.nsh"
