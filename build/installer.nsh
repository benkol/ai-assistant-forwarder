; Extra steps for the NSIS installer built by electron-builder.

!macro customUnInstall
  ; Remove the "start at login" entry the app created.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "AI Assistant Forwarder"
  ; Ask before deleting personal data, but never during an update.
  ${ifNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION "Do you also want to delete your AI Assistant Forwarder data?$\r$\n$\r$\nThis removes the WhatsApp link, your chosen chats, your email sign-in and settings from this computer.$\r$\n$\r$\nChoose No to keep them in case you install the app again." /SD IDNO IDNO keepData
      RMDir /r "$APPDATA\AI Assistant Forwarder"
    keepData:
  ${endIf}
!macroend
