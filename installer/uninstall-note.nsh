; Shown after a normal uninstall; a silent uninstall (/S) stays quiet.
; 1031 = German; every other language of the uninstall window gets English.
!macro customUnInstall
  ${ifNot} ${Silent}
    ${If} $LANGUAGE == 1031
      MessageBox MB_OK|MB_ICONINFORMATION "COD4X CONTROL wurde entfernt. Ihre Server, der Tresor und die Einstellungen bleiben erhalten in:$\r$\n$APPDATA\cod4x-control-installer$\r$\nLöschen Sie diesen Ordner von Hand, wenn Sie alles entfernen möchten."
    ${Else}
      MessageBox MB_OK|MB_ICONINFORMATION "COD4X CONTROL was removed. Your servers, vault and settings are kept in:$\r$\n$APPDATA\cod4x-control-installer$\r$\nDelete that folder by hand if you want to remove everything."
    ${EndIf}
  ${endIf}
!macroend
