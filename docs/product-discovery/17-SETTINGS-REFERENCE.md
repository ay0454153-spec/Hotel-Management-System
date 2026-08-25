# 17 — Settings Reference

**Confidence:** High (verified against `src/screens/Settings.jsx`, `electron/ipc/settings.js`, `electron/ipc/license.js`, `electron/ipc/auth.js`)

> Source: `src/screens/Settings.jsx:108-267`, `electron/ipc/settings.js`, `electron/ipc/license.js:210-284`, `electron/ipc/auth.js`

---

## 1. Settings storage

- **Table:** `settings` (key-value, TEXT both)
- **Access:** Owner only (per `Users.jsx:129-144` matrix)
- **Registry backup:** Selected settings backed up to Windows Registry (`HKCU\Software\SamindraPos`)
- **Load on startup:** All settings loaded into `settingsStore` (Zustand)

> Source: `database/schema.js:226-231`, `src/store/settingsStore.js`, `electron/ipc/license.js:210-284`

---

## 2. Complete settings inventory

### Business Information
> Source: `Settings.jsx:108-145`

| Key | Default | Purpose |
|---|---|---|
| `restaurant_name` | — | Restaurant name (printed on receipts, excise) |
| `restaurant_address` | — | Address (printed on receipts) |
| `restaurant_phone` | — | Phone (printed on receipts) |
| `restaurant_email` | — | Email |
| `restaurant_gstin` | — | GSTIN (printed on receipts) |
| `license_number` | — | Bar license number (printed on receipts) |
| `opening_time` | — | Opening time |
| `closing_time` | — | Closing time |
| `last_restaurant_logo` | — | Logo emoji |

### Billing
> Source: `Settings.jsx:147-175`

| Key | Default | Purpose |
|---|---|---|
| `bill_prefix` | 'BILL' | Bill number prefix |
| `bill_starting_number` | '1' | Starting bill number |
| `service_charge_enabled` | 'false' | Enable service charge |
| `service_charge_percent` | '10' | Service charge percentage |

### Tax
> Source: `Settings.jsx:177-200`

| Key | Default | Purpose |
|---|---|---|
| `food_gst_percent` | '5' | Food GST rate (%) |
| `liquor_gst_percent` | '28' | Liquor excise rate (%) |
| `currency_symbol` | '₹' | Currency symbol for display |

### Excise
> Source: `Settings.jsx:202-225`

| Key | Default | Purpose |
|---|---|---|
| `excise_licence_number` | — | FL Licence Number |
| `excise_licence_type` | — | FL-III, FL-BR-II, CL-III |
| `excise_district` | — | Excise Zone/District |
| `excise_capacity` | — | Licensed Capacity |

### Printer
> Source: `Settings.jsx:227-250`

| Key | Default | Purpose |
|---|---|---|
| `thermal_printer_name` | — | Selected printer name |
| `thermal_paper_size` | '80mm' | Paper size: 58mm or 80mm |
| `thermal_copies` | '1' | Number of copies (1 or 2) |
| `thermal_auto_print` | 'false' | Auto-print on bill generation |
| `thermal_font_size` | '14' | Receipt font size |

### Receipt
> Source: `Settings.jsx:252-262`

| Key | Default | Purpose |
|---|---|---|
| `receipt_footer_text` | "You made our day!..." | Custom footer text |

### Security
> Source: `Settings.jsx:264-285`

| Key | Default | Purpose |
|---|---|---|
| `owner_autologin_enabled` | 'true' | Owner auto-login bypass |
| `session_timeout_hours` | '24' | Session duration (hours) |
| `require_pin_on_resume` | 'false' | Require PIN on window resume |
| `lock_screen_after_idle` | 'false' | Lock screen after 15min idle |

### License
> Source: `Settings.jsx:287-300`, `electron/ipc/license.js`

| Key | Default | Purpose |
|---|---|---|
| `activation_key` | — | License activation key |
| `install_date` | — | Install date (for trial calculation) |

### Setup
> Source: `electron/ipc/auth.js`

| Key | Default | Purpose |
|---|---|---|
| `setup_complete` | 'false' | Setup wizard completion flag |

### Auto-seed
> Source: `database/db.js`

| Key | Default | Purpose |
|---|---|---|
| `auto_seeded` | 'false' | Auto-seed completion flag |
| `menu_seeded` | 'false' | Menu seed completion flag |

---

## 3. Settings operations

> Source: `electron/ipc/settings.js`, `electron/preload.js`

| Method | IPC Channel | Purpose |
|---|---|---|
| `getAll()` | `settings:getAll` | All settings as key-value object |
| `get(key)` | `settings:get` | Single setting |
| `set(key, value)` | `settings:set` | Set single setting |
| `setMany(pairs)` | `settings:setMany` | Set multiple settings (transactional) |

---

## 4. Registry backup

> Source: `electron/ipc/license.js:210-284`

### Registry location
```
HKEY_CURRENT_USER\Software\SamindraPos
```

### Operations

| Method | IPC Channel | Purpose |
|---|---|---|
| `saveSettings()` | `registry:saveSettings` | Backup settings to Registry |
| `getSettings()` | `registry:getSettings` | Retrieve settings from Registry |
| `restoreSettings()` | `registry:restoreSettings` | Restore settings from Registry to DB |

### What gets backed up
- Activation key
- Selected business settings
- License-related settings

### Purpose
- Survives database corruption
- Survives uninstall (Registry persists)
- Allows re-activation without contacting support

---

## 5. Session timeout discrepancy

> **Documentation discrepancy:** The session timeout default differs between components:
> - `App.jsx:67-70` — defaults to **24 hours** if `session_timeout_hours` not set
> - `authStore.js:24-35` — defaults to **12 hours** in helper methods
> - `INSTALLATION_GUIDE.md` — states **12 hours**
>
> The actual default depends on which code path executes. Settings UI allows configuration.

---

## 6. Settings UI sections

> Source: `src/screens/Settings.jsx:108-300`

```
Settings
├── Business Information
├── Billing
├── Tax
├── Excise
├── Printer
├── Receipt
├── Security
└── License
```

Each section has its own card with form fields. Changes saved individually or via "Save All" button.

---

## 7. What is NOT supported

| Feature | Status |
|---|---|
| Settings import/export (file) | NOT FOUND (via DB backup only) |
| Settings reset to defaults | NOT FOUND |
| Multi-location settings | NOT FOUND |
| User-specific settings | NOT FOUND (global only) |
| Settings change audit log | NOT FOUND |
| Settings validation (e.g., GST % range) | NOT FOUND (free text) |

---

## Confidence

| Setting | Confidence |
|---|---|
| All listed settings keys | High |
| Owner-only access | High |
| Registry backup for activation + business settings | High |
| Session timeout 24h vs 12h discrepancy | High |
| Settings stored as TEXT (key-value) | High |
