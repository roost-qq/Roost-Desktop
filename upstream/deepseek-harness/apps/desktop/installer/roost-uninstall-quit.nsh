; Called after target/ownership validation and before touching payload or registration.
; WM_CLOSE hides the window. Ask the matching installation to run its normal quit path.
!macro RoostWaitForExit
  Push $R0
  Push $R1
  Push $R2
  roostQuitRetry:
  StrCpy $R1 0
  StrCpy $R2 0
  ${Do}
    StrCpy $R0 -1
    System::Call '$PLUGINSDIR\window-frame.dll::InstallerFindProcess(w "$INSTDIR\${APP_EXECUTABLE_FILENAME}") i.R0 ?c'
    ${If} $R0 == 1
      ${ExitDo}
    ${EndIf}
    ${If} $R0 != 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(INSTALLER_UI_ERROR)" /SD IDCANCEL IDRETRY roostQuitRetry
      SetErrorLevel 2
      Quit
    ${EndIf}
    ${If} $R1 >= 80
      MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "$(INSTALLER_RUNNING)" /SD IDCANCEL IDRETRY roostQuitRetry
      SetErrorLevel 2
      Quit
    ${EndIf}
    ; Retry discovery during startup. Never repeat a delivered quit while the
    ; user is deciding whether to save a form or finish a running task.
    ${If} $R2 == 0
      System::Call '$PLUGINSDIR\window-frame.dll::InstallerRequestRoostQuit(w "$INSTDIR\${APP_EXECUTABLE_FILENAME}") i.R2 ?c'
    ${EndIf}
    Sleep 250
    IntOp $R1 $R1 + 1
  ${Loop}
  Pop $R2
  Pop $R1
  Pop $R0
!macroend
