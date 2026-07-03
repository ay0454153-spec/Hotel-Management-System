; Custom NSIS script for Samindra POS
; This script handles pre-uninstall backup to Documents folder

!include "FileFunc.nsh"

Function preUninstallBackup
  ; Check if DB exists before uninstalling
  IfFileExists "$APPDATA\samindra\samindra.db" 0 +4
    ; Create Documents/SamindraBackups folder if it doesn't exist
    CreateDirectory "$DOCUMENTS\SamindraBackups"
    
    ; Generate timestamp for backup filename
    ; Format: samindra-backup-YYYY-MM-DD-HH-MM-SS.db
    ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
    StrCpy $7 "$0-$1-$2-$4-$5-$6"
    
    ; Copy DB to Documents folder
    CopyFiles "$APPDATA\samindra\samindra.db" "$DOCUMENTS\SamindraBackups\samindra-backup-$7.db"
    
    ; Log the backup operation
    DetailPrint "Database backed up to: $DOCUMENTS\SamindraBackups\samindra-backup-$7.db"
FunctionEnd

Function preUpdateBackup
  ; Check if app is already installed (pre-update backup)
  IfFileExists "$INSTDIR\Samindra.exe" 0 +4
    ; Read current version from registry
    ReadRegStr $0 HKLM "Software\Samindra POS" "DisplayVersion"
    
    ; If version exists, backup DB before update
    StrCmp $0 "" +3
      ; Create Documents/SamindraBackups folder if it doesn't exist
      CreateDirectory "$DOCUMENTS\SamindraBackups"
      
      ; Copy DB to Documents folder with version number
      CopyFiles "$APPDATA\samindra\samindra.db" "$DOCUMENTS\SamindraBackups\samindra-pre-update-$0.db"
      
      ; Log the backup operation
      DetailPrint "Database backed up before update to: $DOCUMENTS\SamindraBackups\samindra-pre-update-$0.db"
FunctionEnd
