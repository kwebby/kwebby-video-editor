; Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
; © 2026 Kwebby · Ramanpal Singh. All rights reserved.
; Credit line at the bottom of every Windows installer page (electron-builder includes this file automatically).
!macro customHeader
  BrandingText "kwebby.com · Ramanpal Singh"
!macroend

; electron-builder registers the command that opens .veproj files without quotes around the app's path, which contains
; spaces. This runs right after that and corrects it. The key uses the fileAssociations name in electron-builder.yml.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\Video Editor Project\shell\open\command" "" '"$appExe" "%1"'
!macroend

; On uninstall, electron-builder removes that file type but leaves .veproj pointing to it.
!macro customUnInstall
  Push $0
  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\.veproj" ""
  ${If} $0 == "Video Editor Project"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.veproj" ""
  ${EndIf}
  Pop $0
!macroend
