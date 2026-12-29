; Shown after a normal uninstall; a silent uninstall (/S) stays quiet.
!macro customUnInstall
  ${ifNot} ${Silent}
    MessageBox MB_OK|MB_ICONINFORMATION "COD4X CONTROL was removed. Your servers, vault and settings are kept in:$\r$\n$APPDATA\cod4x-control-installer$\r$\nDelete that folder by hand if you want to remove everything."
  ${endIf}
!macroend
