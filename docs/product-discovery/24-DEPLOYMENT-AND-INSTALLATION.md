# 24 — Deployment & Installation

**Confidence:** High (verified against `package.json`, `docs/INSTALLATION_GUIDE.md`, `docs/QUICK_START_GUIDE.md`, `electron/main.js`)

> Source: `package.json:41-77`, `docs/INSTALLATION_GUIDE.md`, `docs/QUICK_START_GUIDE.md`, `electron/main.js`, `database/db.js:44-54`

---

## 1. System requirements

> Source: `docs/INSTALLATION_GUIDE.md:1-30`, `package.json`

| Requirement | Minimum | Recommended |
|---|---|---|
| OS | Windows 10 (64-bit) | Windows 11 (64-bit) |
| RAM | 4 GB | 8 GB |
| Disk space | 500 MB | 1 GB |
| Display | 1024×768 | 1440×900 |
| Printer | Thermal 58mm or 80mm | Thermal 80mm |
| Internet | Not required | Not required (offline) |

**NOT SUPPORTED:** macOS, Linux, mobile, web browser, tablet.

---

## 2. Installation methods

### Method 1: NSIS Installer (primary)
> Source: `package.json:41-77`

**File:** `HotelBarDost Setup 1.0.0.exe` (output of `electron-builder`)

**Process:**
1. Download installer from support
2. Run `HotelBarDost Setup 1.0.0.exe`
3. NSIS wizard:
   - Welcome screen
   - License agreement
   - Installation directory (default: `C:\Program Files\HotelBarDost`)
   - Install
   - Complete
4. Desktop shortcut created
5. Start menu entry created

**Properties:**
- `oneClick: false` — Multi-step wizard (not one-click)
- `allowToChangeInstallationDirectory: true` — User can choose folder
- `perMachine: false` — Per-user install (no admin required)

### Method 2: Portable (if built)
- Not configured in current `package.json`
- Could be added with `target: ['nsis', 'portable']`

---

## 3. First-run setup

> Source: `electron/ipc/auth.js` (isSetupComplete, setup), `src/screens/Login.jsx`

### Trigger
- No users in database, OR
- `setup_complete` setting is false

### Setup wizard (6 steps)
1. **Welcome** — "Get Started" button
2. **Restaurant Information** — name, address, phone, email, GSTIN
3. **Owner Account** — name, email, password (min 6), confirm
4. **PIN Setup** — 4-digit PIN, confirm
5. **Tax Settings** — food GST % (default 5), liquor GST % (default 28), currency (default ₹)
6. **Completion** — saves settings, creates owner, seeds tables + menu, loads dashboard

### Auto-seed on first run
> Source: `database/db.js:588-697, 959-995`

- 10 default tables (T-01 to T-10)
- 19 default menu items (8 starters, 11 main course)
- 3 default categories (Starters, Main Course, Liquor)
- 90+ liquor brands (Beer, Gin, Rum, Vodka, Whisky, Wine)

---

## 4. File system layout

### Installed files
```
C:\Program Files\HotelBarDost\ (or chosen directory)
├── HotelBarDost.exe                    # Main executable
├── resources/
│   ├── app.asar                    # Packed app code
│   └── app.asar.unpacked/
│       └── node_modules/
│           └── sql.js/dist/        # WASM SQLite (unpacked for native loading)
└── docs/                           # Documentation (in resources)
```

### User data
```
%APPDATA%\samindra\                 # C:\Users\[user]\AppData\Roaming\samindra\
├── samindra.db                     # Main database
└── backups/
    ├── samindra-{timestamp}.db     # Manual + auto backups
    ├── samindra-{timestamp}.db.meta.json
    └── shifts/
        └── samindra-{timestamp}.db # Shift-close backups
```

### Documents backup
```
Documents\SamindraBackups\
├── samindra-{timestamp}.db
└── samindra-{timestamp}.db.meta.json
```

### Windows Registry
```
HKEY_CURRENT_USER\Software\SamindraPos
├── activation_key                  # License key backup
├── install_date                    # Install date backup
└── [other settings]
```

---

## 5. Build process

> Source: `package.json:13-20`

### Development
```bash
npm install
npm run dev
# Starts Vite dev server (port 5173) + Electron
```

### Production build
```bash
npm run build
# 1. vite build → dist/
# 2. electron-builder → dist-electron/HotelBarDost Setup 1.0.0.exe
```

### Build output
- `dist/` — React build (HTML, CSS, JS)
- `dist-electron/` — Installer (.exe)
- `dist-electron/win-unpacked/` — Unpacked app (for testing)

---

## 6. Update process

### Current method
- **No auto-update** — NOT FOUND
- Manual update: download new installer from support, run it
- NSIS installer handles upgrade (replaces old version)

### Data preservation during update
- DB in `%APPDATA%\samindra\` — **preserved** (not in install dir)
- Backups in userData and Documents — **preserved**
- Registry settings — **preserved**
- Settings in DB — **preserved**

### Schema migrations on update
> Source: `database/db.js:86-586`

- App version change detected → pre-upgrade backup created
- Migrations run automatically (idempotent)
- New seed data added if missing
- DB saved with new schema version

---

## 7. Uninstall

### Process
- Windows Add/Remove Programs → HotelBarDost → Uninstall
- NSIS uninstaller removes:
  - `C:\Program Files\HotelBarDost\` (install directory)
  - Desktop shortcut
  - Start menu entry

### What is preserved after uninstall
- `%APPDATA%\samindra\samindra.db` — **PRESERVED** (in AppData, not install dir)
- `%APPDATA%\samindra\backups\` — **PRESERVED**
- `Documents\SamindraBackups\` — **PRESERVED**
- `HKCU\Software\SamindraPos` — **PRESERVED**

### What is removed
- Application files
- Shortcuts

### Reinstall after uninstall
- DB and settings preserved
- App loads with existing data
- No setup wizard (setup_complete still true)
- License activation preserved (from registry)

---

## 8. Backup & recovery

### Recommended backup strategy
1. **Automatic:** Daily + on shift close (built-in)
2. **Manual:** Before major changes (menu updates, stock adjustments)
3. **External:** Periodically export to USB/cloud (manual export to folder)

### Disaster recovery
1. App won't start (DB corrupted):
   - Auto-restore from backups (built-in)
   - If auto-restore fails: manual restore from Documents/SamindraBackups
2. Computer crash:
   - Install HotelBarDost on new computer
   - Copy backup from `Documents\SamindraBackups\` (or USB export)
   - Restore via Backup screen
3. Uninstall accident:
   - Reinstall HotelBarDost
   - DB in AppData preserved → app loads with data

---

## 9. Multi-terminal deployment

**NOT SUPPORTED.** HotelBarDost is single-terminal only:
- Single-instance lock prevents multiple app instances
- DB is local file (no network database)
- No sync mechanism
- No LAN communication

### Workaround (not recommended)
- Install on multiple computers
- Manual DB export/import between them
- Risk: data conflicts, no merge mechanism

---

## 10. Hardware recommendations

### Thermal printer
- **Supported:** 58mm and 80mm thermal printers
- **Connection:** USB (Windows printer driver)
- **Tested brands (per docs):** Epson, Bixolon, TVS (Indian brand)
- **Configuration:** Settings → Printer → Select printer

### Barcode scanner
- **Supported:** Any USB HID barcode scanner
- **Configuration:** No setup needed — scanner acts as keyboard
- **Usage:** In TablesPOS, scan item barcode → item added to cart

### Cash drawer
- **NOT FOUND:** No explicit cash drawer integration
- **Workaround:** Most thermal printers have RJ11 cash drawer kick — works with printer

---

## 11. What is NOT supported

| Feature | Status |
|---|---|
| macOS build | NOT FOUND |
| Linux build | NOT FOUND |
| Mobile app | NOT FOUND |
| Web app | NOT FOUND |
| Auto-update | NOT FOUND |
| Silent/MSI deployment | NOT FOUND (NSIS only) |
| Remote management | NOT FOUND |
| Multi-terminal | NOT FOUND |
| Cloud sync | NOT FOUND |
| Network database | NOT FOUND |

---

## Confidence

| Finding | Confidence |
|---|---|
| Windows NSIS installer | High |
| Per-user install (no admin) | High |
| DB in AppData (survives uninstall) | High |
| Dual backup locations | High |
| Registry backup of license | High |
| 6-step setup wizard | High |
| Auto-seed on first run | High |
| No auto-update | High |
| No macOS/Linux | High |
| Single-terminal only | High |
