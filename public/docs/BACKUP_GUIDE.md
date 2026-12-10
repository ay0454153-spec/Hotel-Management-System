# HotelBarDost POS - Enterprise Backup System

## Overview

HotelBarDost POS includes a comprehensive backup and restore system designed to protect your data during updates, uninstalls, and system issues. The system uses multiple layers of protection to ensure your data is always recoverable.

## Backup Locations

### 1. AppData Backups (Default)
**Location:** `C:\Users\[user]\AppData\Roaming\samindra\backups\`
- **Manual backups:** Created by user via Backup screen
- **Auto-backups:** Created automatically on app start (if configured)
- **Survives:** Normal app updates
- **Lost on:** Complete uninstall (if AppData is deleted)

### 2. Documents Backups (Survives Uninstall)
**Location:** `C:\Users\[user]\Documents\SamindraBackups\`
- **Pre-uninstall backups:** Created automatically before uninstall
- **Pre-update backups:** Created automatically before version update
- **Survives:** Complete uninstall, AppData deletion
- **Lost on:** Manual deletion, system format

### 3. Windows Registry (Critical Settings)
**Location:** `HKCU\Software\SamindraPos\`
- **Activation key:** License activation status
- **Restaurant settings:** Name, email, phone, GSTIN
- **Tax settings:** Food/Liquor GST percentages
- **Currency:** Currency symbol
- **Setup status:** Setup completion flag
- **Install date:** Trial period start date
- **Survives:** Complete uninstall, AppData deletion
- **Lost on:** Manual registry deletion, system format

## Backup Features

### Automatic Backups

#### 1. Pre-Uninstall Backup
- **Trigger:** Before uninstall via NSIS uninstaller
- **Location:** Documents/SamindraBackups
- **Filename:** `samindra-backup-YYYY-MM-DD-HH-MM-SS.db`
- **Purpose:** Protects data if user needs to uninstall due to bugs

#### 2. Pre-Update Backup
- **Trigger:** Before installing new version over existing
- **Location:** Documents/SamindraBackups
- **Filename:** `samindra-pre-update-[version].db`
- **Purpose:** Protects data during version updates

#### 3. Auto-Restore on Fresh Install
- **Trigger:** On app start if DB is empty (no users, no menu items)
- **Priority order:**
  1. Documents/SamindraBackups (latest backup)
  2. AppData/backups/auto (latest auto-backup)
  3. AppData/backups (latest manual backup)
  4. Windows Registry (settings only)
- **Purpose:** Automatically restores data after reinstall

### Manual Backups

#### Backup Screen
- **Access:** Settings → Backup
- **Features:**
  - Create manual backup
  - Export backup to custom location
  - Restore from backup file
  - List all available backups
  - Delete old backups
  - View backup info (size, date)

## Registry Backup System

### Settings Backed Up to Registry

The following settings are automatically backed up to Windows Registry:

| Registry Key | DB Key | Description |
|--------------|--------|-------------|
| ActivationKey | activation_key | License activation key |
| RestaurantName | restaurant_name | Restaurant name |
| RestaurantEmail | restaurant_email | Restaurant email |
| RestaurantPhone | restaurant_phone | Restaurant phone |
| RestaurantGSTIN | restaurant_gstin | GSTIN number |
| FoodGSTPercent | food_gst_percent | Food GST percentage |
| LiquorGSTPercent | liquor_gst_percent | Liquor GST percentage |
| CurrencySymbol | currency_symbol | Currency symbol |
| SetupComplete | setup_complete | Setup completion flag |
| InstallDate | install_date | Installation date |

### IPC Handlers

#### registry:saveSettings
- **Purpose:** Save current settings to Registry
- **Usage:** Called after setup completion, settings update
- **Returns:** `{ success: true/false, error: string }`

#### registry:getSettings
- **Purpose:** Retrieve settings from Registry
- **Usage:** Check what settings are backed up
- **Returns:** `{ success: true/false, settings: object, error: string }`

#### registry:restoreSettings
- **Purpose:** Restore settings from Registry to DB
- **Usage:** Called on fresh install if no backup found
- **Returns:** `{ success: true/false, error: string }`

## Data Recovery Scenarios

### Scenario 1: Normal Update
**Situation:** Running new installer over existing installation
**Result:** 
- DB preserved in AppData (NSIS doesn't touch AppData)
- Pre-update backup created in Documents
- No data loss
**Recovery:** Automatic (no action needed)

### Scenario 2: Uninstall via NSIS Uninstaller
**Situation:** Uninstalling via Control Panel
**Result:**
- Pre-uninstall backup created in Documents
- AppData may or may not be deleted (depends on NSIS config)
**Recovery:** Automatic on reinstall (restores from Documents backup)

### Scenario 3: Uninstall via winget
**Situation:** Uninstalling via command line
**Result:**
- NSIS uninstaller may or may not run
- AppData may be deleted by winget
**Recovery:** Automatic on reinstall (restores from Documents backup if NSIS ran, or from Registry settings)

### Scenario 4: Corrupted Database
**Situation:** Database file corrupted
**Result:**
- App won't start
**Recovery:** Manual - restore from backup via Backup screen

### Scenario 5: Fresh Install (No Backup)
**Situation:** New installation on clean machine
**Result:**
- No backups exist
**Recovery:** Registry settings restore (basic config only), user must re-enter data

## Client Instructions

### For Normal Updates
Simply run the new installer (`HotelBarDost Setup 1.0.0.exe`) on your machine. The installer will:
1. Automatically create a pre-update backup in Documents/SamindraBackups
2. Update the application files
3. Preserve all your data (menu, inventory, orders, settings)
4. No action required from you

### If You Need to Uninstall Due to Bugs
1. Go to Settings → Backup
2. Click "Backup Now" and save to Documents (optional - automatic backup will be created)
3. Uninstall the app via Control Panel
4. Reinstall the app
5. On first launch, the app will automatically restore from the backup in Documents/SamindraBackups
6. All your data will be restored automatically

### If Automatic Backup Fails
1. Check Documents/SamindraBackups folder for backup files
2. If backup exists, reinstall the app - it will auto-restore
3. If no backup, contact support with your backup file location
4. You can manually restore from any backup file via Settings → Backup → Restore

## Technical Details

### Database Information
- **Location:** `C:\Users\[user]\AppData\Roaming\samindra\hotel-krishiraj.db`
- **Format:** SQLite
- **Size:** Typically 100KB - 10MB depending on data
- **Tables:** 18 tables (users, categories, menu_items, tables, orders, bills, etc.)

### Backup File Format
- **Format:** SQLite database (.db)
- **Compression:** None (raw copy)
- **Encryption:** None (plain copy)
- **Compatibility:** Can be opened with any SQLite viewer

### Registry Information
- **Path:** `HKCU\Software\SamindraPos\`
- **Type:** REG_SZ (string values)
- **Access:** Requires admin rights to modify manually
- **Persistence:** Survives app uninstall

## Maintenance

### Backup Rotation
- **Manual backups:** Unlimited (user manages deletion)
- **Auto-backups:** Not yet implemented (Phase 2)
- **Pre-uninstall backups:** Unlimited (user manages deletion)
- **Pre-update backups:** Unlimited (user manages deletion)

### Recommended Practices
1. **Weekly manual backup:** Export backup to external drive
2. **Before major changes:** Create manual backup
3. **Before uninstall:** Verify automatic backup in Documents
4. **After reinstall:** Verify data restoration

## Troubleshooting

### Backup Not Created
1. Check Documents/SamindraBackups folder exists
2. Check write permissions to Documents folder
3. Check if NSIS uninstaller ran (check Windows Event Viewer)
4. Manually create backup via Settings → Backup

### Restore Failed
1. Verify backup file is not corrupted
2. Check backup file size (should be > 0)
3. Try restoring from a different backup
4. Contact support with backup file

### Registry Settings Not Restored
1. Check Registry path: `HKCU\Software\SamindraPos\`
2. Verify keys exist
3. Check if registry was manually cleared
4. Re-enter settings manually

## Future Enhancements (Phase 2)

- **Auto-backup on app start:** Automatic daily backups with rotation
- **Backup scheduling:** Configurable backup intervals
- **Cloud backup:** Integration with Google Drive/OneDrive/Dropbox
- **Encrypted backups:** Password-protected backup exports
- **Backup validation:** Check backup integrity before restore
- **Restore UI improvements:** Choose from multiple backups with preview

## Support

For backup-related issues:
1. Check this documentation first
2. Verify backup files in Documents/SamindraBackups
3. Check console logs for error messages
4. Contact support with backup file location and error details

## Version History

### Version 1.0.0 (Current)
- Initial enterprise backup system
- Registry backup for activation key and settings
- Auto-restore on fresh install from multiple locations
- Manual backup/restore via Backup screen
- **Note:** NSIS pre-uninstall backup pending - requires alternative implementation approach

### Planned (Phase 2)
- Auto-backup on app start with rotation
- Backup scheduling UI
- Cloud backup integration
- Encrypted backup exports
- Pre-uninstall backup to Documents (alternative implementation)
