# HotelBarDost POS - Installation Guide

**Version:** 1.0.0  
**Company:** Mentark Tech Private Limited  
**Support:** 8421470722 (HotelBarDost) | 9 AM - 10 PM

---

## System Requirements

### Operating System
- Windows 10 (64-bit) or later
- Windows 11 (64-bit) or later

**Note:** HotelBarDost POS is not compatible with macOS or Linux.

### Hardware Requirements

**Minimum:**
- Processor: Intel Core i3 or equivalent
- RAM: 4GB
- Storage: 20GB free disk space
- Display: 1440x900 resolution or higher
- Input: Mouse and keyboard

**Recommended:**
- Processor: Intel Core i5 or equivalent
- RAM: 8GB
- Storage: 50GB free disk space
- Display: 1920x1080 resolution or higher
- Input: Mouse and keyboard

### Peripherals (Optional)

**Thermal Printer:**
- 58mm or 80mm thermal printer
- USB connection
- Windows printer driver

**Barcode Scanner:**
- USB barcode scanner
- Compatible with standard keyboard emulation

**Cash Drawer:**
- USB cash drawer (optional)
- Connects via printer or directly

---

## Installation Steps

### Step 1: Download Installer

1. Contact support at 8421470722 to receive the installer
2. Download the installer file: `HotelBarDost Setup 1.0.0.exe`
3. Save the file to your desktop or downloads folder

### Step 2: Run Installer

1. Double-click `HotelBarDost Setup 1.0.0.exe`
2. If Windows SmartScreen appears, click "More info" then "Run anyway"
3. Click "Next" to begin installation

### Step 3: Choose Installation Location

1. Default location: `C:\Users\[YourName]\AppData\Local\Programs\samindra`
2. Click "Browse" to choose a different location if needed
3. Click "Next"

### Step 4: Select Start Menu Folder

1. Default: "HotelBarDost"
2. Click "Next" to continue

### Step 5: Create Desktop Shortcut

1. Check "Create a desktop shortcut"
2. Click "Next"

### Step 6: Install

1. Click "Install" to begin installation
2. Wait for installation to complete (approximately 2-3 minutes)
3. Click "Finish" to launch HotelBarDost POS

---

## First-Time Setup

### Setup Wizard

When you first launch HotelBarDost POS, the Setup Wizard will appear automatically.

#### Welcome Screen
- Click "Get Started" to begin

#### Restaurant Information
- **Restaurant Name:** Enter your restaurant name
- **Address:** Enter your restaurant address
- **Phone:** Enter your restaurant phone number
- **Email:** Enter your restaurant email
- **GSTIN:** Enter your GSTIN number (if applicable)
- Click "Next"

#### Owner Account
- **Owner Name:** Enter your name
- **Email:** Enter your email address
- **Password:** Create a strong password (minimum 6 characters)
- **Confirm Password:** Re-enter your password
- Click "Next"

#### PIN Setup
- **PIN:** Create a 4-digit PIN for quick login
- **Confirm PIN:** Re-enter your PIN
- Click "Next"

#### Tax Settings
- **Food GST %:** Enter food GST percentage (default: 5%)
- **Liquor GST %:** Enter liquor GST percentage (default: 28%)
- **Currency Symbol:** Enter currency symbol (default: ₹)
- Click "Next"

#### Completion
- Review your settings
- Click "Complete Setup"
- HotelBarDost POS will initialize and load the dashboard

---

## Printer Setup

### Thermal Printer Installation

**Supported Features:**
- 58mm and 80mm thermal printer support
- Windows printer enumeration
- Receipt printing via Electron's print API
- Configurable paper size and copies
- Printer selection in Settings

### Printer Requirements

**Hardware:**
- USB thermal printer (58mm or 80mm)
- Windows printer driver installed
- Printer configured in Windows

**Recommended Printers:**
- POS-5890 (58mm)
- POS-80 (80mm)
- Or equivalent thermal printers

### Configuration in HotelBarDost POS

**Step 1: Install Printer Driver**
1. Connect thermal printer via USB
2. Install Windows printer driver (included with printer)
3. Configure printer in Windows Settings
4. Test printer with Windows test print

**Step 2: Configure in HotelBarDost POS**
1. Open HotelBarDost POS
2. Go to Settings > Printer Settings
3. Select your thermal printer from dropdown
4. Choose paper size (58mm or 80mm)
5. Set number of copies (default: 1)
6. Click "Save"

**Step 3: Test Print**
1. Create a test order
2. Generate bill
3. Click "Print Receipt"
4. Verify print quality and alignment

### Printing Receipts

**Automatic Printing:**
- Receipts print automatically after payment
- Uses configured printer and settings
- Silent printing (no print dialog)

**Manual Printing:**
- Go to Reports > View Bill
- Click "Print Receipt"
- Select bill to print

### Implementation Details

**Technical Implementation:**
- Uses Electron's `webContents.print()` API
- IPC handler: `billing:printBill` in `electron/ipc/billing.js`
- Creates hidden BrowserWindow to render receipt HTML
- 15-second print timeout for error handling
- Supports 58mm and 80mm paper sizes via configuration

**Printer Enumeration:**
- IPC handler: `billing:getPrinters` lists Windows printers
- Uses `win.webContents.getPrintersAsync()` for printer detection
- Returns printer name, default status, and status

### Troubleshooting

**Printer Not Detected:**
- Check USB connection
- Verify printer is installed in Windows
- Check printer is online
- Restart HotelBarDost POS

**Print Quality Poor:**
- Check paper alignment
- Clean print head
- Replace paper roll
- Adjust print settings in Windows

**Receipt Not Printing:**
- Verify printer is selected in Settings
- Check printer is online
- Check paper is loaded
- Check Windows print queue

---

## Database Location

HotelBarDost POS uses SQLite database stored locally:

**Database Path:**
```
C:\Users\[YourName]\AppData\Local\samindra\samindra.db
```

**Database Features:**
- Automatic migration on startup
- Backup and restore functionality
- Export to external location

---

## Uninstallation

### Step 1: Uninstall Application

1. Go to Control Panel > Programs and Features
2. Find "HotelBarDost" in the list
3. Right-click and select "Uninstall"
4. Follow the uninstall wizard

### Step 2: Remove Database (Optional)

**Warning:** This will delete all your data.

1. Navigate to: `C:\Users\[YourName]\AppData\Local\samindra`
2. Delete the `samindra.db` file
3. Delete the entire `samindra` folder

**Note:** If you plan to reinstall, keep the database file to preserve your data.

---

## Troubleshooting Installation

### Installation Fails

**Issue:** Installer won't run
- **Solution:** Right-click installer > Run as Administrator
- **Solution:** Disable antivirus temporarily
- **Solution:** Check Windows SmartScreen settings

**Issue:** Installation stops midway
- **Solution:** Ensure sufficient disk space (20GB minimum)
- **Solution:** Close other applications
- **Solution:** Restart computer and try again

### Application Won't Launch

**Issue:** Application crashes on startup
- **Solution:** Check Windows Event Viewer for error logs
- **Solution:** Reinstall the application
- **Solution:** Contact support at 8421470722

**Issue:** Database initialization fails
- **Solution:** Ensure write permissions to AppData folder
- **Solution:** Delete database file and restart (will recreate)
- **Solution:** Contact support at 8421470722

### Performance Issues

**Issue:** Application is slow
- **Solution:** Close other applications
- **Solution:** Check available RAM (minimum 4GB required)
- **Solution:** Restart computer

**Issue:** Application freezes
- **Solution:** Restart the application
- **Solution:** Check for Windows updates
- **Solution:** Contact support at 8421470722

---

## Network Configuration

**Note:** HotelBarDost POS currently runs as a single-terminal application.

**Current Status:**
- No network configuration required
- Database is local (SQLite)
- No internet connection required for basic operations

**Future Enhancements:**
- Multi-terminal support (planned)
- Cloud backup (planned)
- Online payments (planned)

---

## Security Considerations

### Data Security
- Database is stored locally on your computer
- No data is sent to external servers
- Backup database regularly

### User Security
- Strong password required (minimum 6 characters)
- PIN-based authentication for quick access
- Session timeout (default: 12 hours)
- Idle detection with auto-lock (optional)

### System Security
- Windows user account with administrative privileges for installation
- Regular Windows updates recommended
- Antivirus software recommended

---

## License Activation

**License Type:** Custom license  
**License Cost:** Contact support for details  
**Annual Maintenance:** ₹4,000 INR

**Activation Process:**
1. Contact support at 8421470722
2. Provide your restaurant details
3. Receive license key
4. Enter license key in Settings (feature to be implemented)

**Note:** License activation is currently manual. Contact support for activation.

---

## Support

**Contact:** 8421470722 (HotelBarDost)  
**Support Hours:** 9 AM - 10 PM  
**Company:** Mentark Tech Private Limited

**For Installation Issues:**
- Have your Windows version ready
- Have error messages/screenshots ready
- Describe the issue in detail

**For License Issues:**
- Contact support directly
- Provide purchase details
- Provide restaurant information

---

## Next Steps

After successful installation:

1. **Complete Setup Wizard** - Configure restaurant information
2. **Read Quick Start Guide** - Learn basic operations
3. **Read User Guide** - Learn all features
4. **Configure Menu Items** - Add your restaurant's menu
5. **Configure Inventory** - Add your stock items
6. **Configure Tables** - Set up your restaurant tables
7. **Create User Accounts** - Add staff members

---

*This guide covers installation and basic setup. For detailed usage instructions, refer to the User Guide.*
