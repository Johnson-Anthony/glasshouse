; glasshouse's NSIS installer hooks (tauri.conf.json: bundle.windows.nsis.installerHooks).
;
; Uninstalling turns "Open folders with glasshouse" off, as Preferences ->
; Integration does (off_ops in src-tauri/src/commands/integration_win.rs),
; so folders still open after glasshouse is gone. An update runs the old
; uninstaller with /UPDATE, which leaves it on. The MSI does the same in
; windows/integration.wxs.
;
; Uninstalling also forgets the install folder (GLASSHOUSE_FORGET_INSTALL_DIR),
; and installing removes the one 0.2.0 kept under its old publisher name.

; A key under HKCU, if nothing is left in it: no subkeys and no values, the
; default value of any type included. NSIS itself checks (RegEnumKey and
; RegEnumValue at index 0, since NSIS 3.06; Tauri uses 3.13), so a
; key that still holds another program's data is never deleted. The earlier
; check here, with EnumRegValue and ReadRegStr, took a key whose only value
; was a non-string default (REG_DWORD, REG_BINARY) for empty.
!macro GLASSHOUSE_DELETE_IF_EMPTY KEY
  DeleteRegKey /ifnosubkeys /ifnovalues HKCU "${KEY}"
!macroend

; One shell key (Directory or Drive): put back the default verb we replaced,
; unless someone has set another since, then remove our verb.
!macro GLASSHOUSE_FOLDERS_OFF CLASS
  ReadRegStr $R0 HKCU "Software\Classes\${CLASS}\shell" ""
  ${If} $R0 == "glasshouse"
    ReadRegStr $R1 HKCU "Software\Classes\${CLASS}\shell\glasshouse" "GlasshousePreviousDefault"
    ${If} $R1 != ""
      WriteRegStr HKCU "Software\Classes\${CLASS}\shell" "" $R1
    ${Else}
      DeleteRegValue HKCU "Software\Classes\${CLASS}\shell" ""
    ${EndIf}
  ${EndIf}
  DeleteRegKey HKCU "Software\Classes\${CLASS}\shell\glasshouse"
  !insertmacro GLASSHOUSE_DELETE_IF_EMPTY "Software\Classes\${CLASS}\shell"
  !insertmacro GLASSHOUSE_DELETE_IF_EMPTY "Software\Classes\${CLASS}"
!macroend

; The install folder NSIS keeps for the next install, as the default value of
; HKCU\Software\<publisher>\glasshouse, and the language it asked in. NSIS
; clears them only when "Delete application data" is ticked. Tauri's MSI reads
; that value for its own INSTALLDIR (main.wxs, PrevInstallDirNoName), so a
; value left after the setup.exe is gone makes a later MSI install, which is
; per machine, go into the old per-user folder in %LOCALAPPDATA%. The MSI's own
; values in the key (InstallDir, the shortcut flags) stay.
!macro GLASSHOUSE_FORGET_INSTALL_DIR KEY
  DeleteRegValue HKCU "${KEY}" ""
  DeleteRegValue HKCU "${KEY}" "Installer Language"
  !insertmacro GLASSHOUSE_DELETE_IF_EMPTY "${KEY}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; 0.2.0's installers were built with "glasshouse" as the publisher, so its
  ; install folder is under Software\glasshouse\glasshouse, which this one no
  ; longer reads. Left there, the MSI would still read it.
  !if "${MANUPRODUCTKEY}" != "Software\glasshouse\glasshouse"
    !insertmacro GLASSHOUSE_FORGET_INSTALL_DIR "Software\glasshouse\glasshouse"
    !insertmacro GLASSHOUSE_DELETE_IF_EMPTY "Software\glasshouse"
  !endif
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro GLASSHOUSE_FOLDERS_OFF "Directory"
    !insertmacro GLASSHOUSE_FOLDERS_OFF "Drive"
    ; SHCNE_ASSOCCHANGED, so Explorer stops using the old verb.
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
    !insertmacro GLASSHOUSE_FORGET_INSTALL_DIR "${MANUPRODUCTKEY}"
    !insertmacro GLASSHOUSE_DELETE_IF_EMPTY "${MANUKEY}"
  ${EndIf}
!macroend
