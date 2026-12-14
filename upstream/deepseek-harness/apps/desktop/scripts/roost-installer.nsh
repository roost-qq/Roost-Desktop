!define ROOST_DESKTOP_MANUAL_PRODUCT 1
; The native cleanup helper also handles directory changes during an update.
; Do not run electron-builder's subsequent recursive directory removal.
!macro customRemoveFiles
!macroend
!include "${__FILEDIR__}\installer.nsh"
