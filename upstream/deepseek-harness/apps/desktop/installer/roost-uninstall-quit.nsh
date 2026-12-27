; Called after path/ownership checks. Cancel before touching the payload, registry or running application.
!macro RoostCancelOperation
  !ifndef BUILD_UNINSTALLER
    ; The section checks again after extraction. Silent installers have no .onGUIEnd.
    Call dshCleanupDirectories
  !endif
  SetErrorLevel 2
  Quit
!macroend

!macro RoostConfirmQuit ROOT
  !ifdef BUILD_UNINSTALLER
    MessageBox MB_OKCANCEL|MB_DEFBUTTON2|MB_ICONQUESTION "$(INSTALLER_CLOSE_UNINSTALL)$\r$\n$\r$\n${ROOT}" /SD IDCANCEL IDOK roostQuitConfirmed
  !else
    MessageBox MB_OKCANCEL|MB_DEFBUTTON2|MB_ICONQUESTION "$(INSTALLER_CLOSE_INSTALL)$\r$\n$\r$\n${ROOT}" /SD IDCANCEL IDOK roostQuitConfirmed
  !endif
  !insertmacro RoostCancelOperation
  roostQuitConfirmed:
!macroend

; The packaged main window handles the same quit request even when hidden in
; the tray. Never send WM_CLOSE or kill a process based on its name or PID.
!macro RoostConfirmAndWait ROOT
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  StrCpy $R3 0
  roostQuitRetry:
  StrCpy $R1 0
  StrCpy $R2 0
  ${Do}
    StrCpy $R0 -1
    System::Call '$PLUGINSDIR\window-frame.dll::InstallerFindProcess(w "${ROOT}\${APP_EXECUTABLE_FILENAME}") i.R0 ?c'
    ${If} $R0 == 0
      ${If} $R3 == 0
        !insertmacro RoostConfirmQuit "${ROOT}"
        StrCpy $R3 1
      ${EndIf}
      ; Startup can precede the window. Retry discovery, but never repeat a
      ; delivered request until the user explicitly chooses Retry.
      ${If} $R2 == 0
        System::Call '$PLUGINSDIR\window-frame.dll::InstallerRequestRoostQuit(w "${ROOT}\${APP_EXECUTABLE_FILENAME}") i.R2 ?c'
      ${EndIf}
    ${ElseIf} $R0 == 1
      ; All Electron processes are gone. The bundled host may still be
      ; draining. Wait for that exact runtime and never signal arbitrary Node.
      ${If} ${FileExists} "${ROOT}\resources\runtime\primary-runtime\dependencies\node\bin\node.exe"
        StrCpy $R0 -1
        System::Call '$PLUGINSDIR\window-frame.dll::InstallerFindProcess(w "${ROOT}\resources\runtime\primary-runtime\dependencies\node\bin\node.exe") i.R0 ?c'
      ${EndIf}
      ${If} $R0 == 1
        ${ExitDo}
      ${EndIf}
    ${EndIf}
    ${If} $R0 != 0
    ${OrIf} $R1 >= 80
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(INSTALLER_CLOSE_RETRY)$\r$\n$\r$\n${ROOT}" /SD IDCANCEL IDRETRY roostQuitRetry
      !insertmacro RoostCancelOperation
    ${EndIf}
    Sleep 250
    IntOp $R1 $R1 + 1
  ${Loop}
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  ClearErrors
!macroend
