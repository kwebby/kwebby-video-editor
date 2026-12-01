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
