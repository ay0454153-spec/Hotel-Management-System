# 19 — Licensing & Activation

**Confidence:** High (verified against `electron/ipc/license.js`, `electron/utils/machineId.js`, `src/screens/Activation.jsx`)

> Source: `electron/ipc/license.js:1-284`, `electron/utils/machineId.js:1-60`, `src/screens/Activation.jsx:64-374`

---

## 1. License model

| Property | Value | Source |
|---|---|---|
| License type | Perpetual, machine-bound | `license.js`, `machineId.js` |
| Trial period | 2 days | `license.js:8` (`TRIAL_DAYS = 2`) |
| Activation method | HMAC-SHA256 key validation | `machineId.js` |
| Storage | DB settings + Windows Registry | `license.js:11-35` |
| Online verification | NOT FOUND | Offline only |
| Floating license | NOT FOUND | Per-machine |
| Renewal/expiry | NOT FOUND | Perpetual after activation |

---

## 2. Machine ID generation

> Source: `electron/utils/machineId.js:6-25`

```javascript
function getMachineId() {
  const hostname = os.hostname()
  const platform = os.platform()
  const arch = os.arch()
  const cpus = os.cpus()
  const cpuModel = cpus.length > 0 ? cpus[0].model : 'unknown'
  const totalMem = os.totalmem()
  const userInfo = os.userInfo().username

  const rawId = `${hostname}|${platform}|${arch}|${cpuModel}|${totalMem}|${userInfo}`
  const hash = crypto.createHash('sha256').update(rawId).digest('hex')
  return hash
}
```

### Components
- Hostname
- Platform (e.g., 'win32')
- Architecture (e.g., 'x64')
- CPU model
- Total memory
- Username

### Output
- 64-character SHA-256 hex string
- Displayed on Activation screen with copy button

### Stability
- Stable across app restarts
- Changes if: hardware changes (CPU, RAM), OS reinstall, username change
- Does NOT change for: app updates, app reinstall

---

## 3. Activation key validation

> Source: `electron/utils/machineId.js` (validateActivationKey)

### Algorithm
```javascript
function validateActivationKey(machineId, activationKey) {
  // HMAC-SHA256 of machineId with app secret
  const expectedKey = crypto.createHmac('sha256', APP_SECRET)
    .update(machineId)
    .digest('hex')
  // Compare with provided key (format: XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX)
  const normalizedKey = activationKey.replace(/-/g, '').toLowerCase()
  return crypto.timingSafeEqual(
    Buffer.from(expectedKey, 'hex'),
    Buffer.from(normalizedKey, 'hex')
  )
}
```

### Key format
- 64 hex characters (8 groups of 4 hex chars separated by hyphens)
- Example: `A1B2-C3D4-E5F6-7890-1234-5678-9ABC-DEF0-1234-5678-9ABC-DEF0-1234-5678-9ABC-DEF0`

### Security
- Uses `crypto.timingSafeEqual` to prevent timing attacks
- App secret embedded in code (not configurable)

---

## 4. License status

> Source: `electron/ipc/license.js:84-171`

### Status values
| Status | Condition | Behavior |
|---|---|---|
| `activated` | Valid activation key in DB | App loads normally |
| `trial` | No key, install_date within 2 days | App loads, shows days remaining |
| `expired` | No key, install_date > 2 days ago | App blocked at Activation screen |

### getStatus handler
```javascript
ipcMain.handle('license:getStatus', async () => {
  const activationKey = getSetting('activation_key')
  const installDate = getSetting('install_date')

  if (activationKey) {
    const machineId = getMachineId()
    if (validateActivationKey(machineId, activationKey)) {
      return { status: 'activated', machineId }
    }
  }

  if (!installDate) {
    // First run — set install date
    setSetting('install_date', new Date().toISOString())
    return { status: 'trial', machineId, daysRemaining: TRIAL_DAYS }
  }

  const daysSinceInstall = Math.floor((Date.now() - new Date(installDate).getTime()) / (1000 * 60 * 60 * 24))
  const daysRemaining = TRIAL_DAYS - daysSinceInstall

  if (daysRemaining > 0) {
    return { status: 'trial', machineId, daysRemaining }
  }

  return { status: 'expired', machineId }
})
```

---

## 5. Activation process

> Source: `src/screens/Activation.jsx:64-374`, `electron/ipc/license.js:173-208`

### User flow
1. App starts → `license:getStatus` called (5s timeout)
2. If `expired` → Activation screen shown, app blocked
3. If `trial` → Activation screen shown with "Continue Trial" option
4. If `activated` → App loads normally

### On Activation screen
1. Machine ID displayed with copy button
2. User contacts support: "Contact HotelBarDost: 8421470722"
3. Support generates activation key using machine ID + app secret
4. User enters key in input field
5. Clicks "Activate Software"
6. `license:activate(key)` called
7. System validates key against machine ID
8. If valid:
   - Saves key to DB settings (`activation_key`)
   - Saves key to Windows Registry
   - Returns success
   - App reloads
9. If invalid:
   - Returns error
   - User can retry

### Registry backup
> Source: `electron/ipc/license.js:11-35`

```javascript
// On activation:
const registryKey = 'HKCU\\Software\\SamindraPos'
registry.set(registryKey, 'activation_key', winreg.REG_SZ, activationKey)
registry.set(registryKey, 'install_date', winreg.REG_SZ, installDate)
```

### Purpose of registry backup
- Survives DB corruption
- Survives uninstall
- Allows re-activation without contacting support (if same machine)

---

## 6. Trial period

> Source: `electron/ipc/license.js:8`

```javascript
const TRIAL_DAYS = 2
```

### Behavior
- First run: `install_date` set to current date
- Each subsequent run: calculates days since install
- If days remaining > 0: trial active
- If days remaining <= 0: expired

### Trial limitations
- **Full functionality during trial** — no feature restrictions
- Only limitation: time (2 days)

### Trial UI
- Banner: "Trial: X days remaining"
- "Continue Trial" button (skips activation)
- "Activate Software" button (proceeds to activation)

---

## 7. License check on app start

> Source: `src/App.jsx:197-206`

```javascript
useEffect(() => {
  const checkLicense = async () => {
    try {
      const result = await Promise.race([
        window.api.license.getStatus(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000))
      ])
      setLicenseStatus(result.status)
      setMachineId(result.machineId)
    } catch (e) {
      // On timeout/error, allow app to load (fail open)
      setLicenseStatus('activated')
    }
  }
  checkLicense()
}, [])
```

### Timeout behavior
- 5-second timeout
- On timeout: **fails open** (allows app to load)
- Rationale: don't block user if license check fails for technical reasons

### Blocking behavior
> Source: `src/App.jsx:299-301`

```javascript
if (licenseStatus === 'expired' || licenseStatus === 'trial') {
  return <ActivationScreen ... />
}
```

- `expired`: Activation screen shown, must activate
- `trial`: Activation screen shown, can continue trial
- `activated`: App loads normally

---

## 8. Registry settings backup/restore

> Source: `electron/ipc/license.js:210-284`

### saveSettings
- Backs up selected settings to Registry
- Includes: activation_key, install_date, restaurant info, excise info

### getSettings
- Reads settings from Registry
- Returns as key-value object

### restoreSettings
- Reads from Registry
- Writes to DB settings table
- Used for recovery after DB corruption

---

## 9. Commercial terms

> Source: `electron/ipc/help.js:23`, `docs/ADMIN_GUIDE.md:6`, `docs/INSTALLATION_GUIDE.md:340`

| Term | Value | Confidence |
|---|---|---|
| Annual maintenance | ₹4,000 INR | High (code + 2 docs) |
| Trial period | 2 days | High (code) |
| Support | Manual activation via phone/WhatsApp | High |
| Support contact | HotelBarDost, 8421470722 | High |
| Support hours | 9 AM - 10 PM | High |
| Support email | hotelbardost@gmail.com | High |

### Documentation discrepancy
> Some older docs (`QUICK_START_GUIDE.md`, `USER_GUIDE.md` headers) list annual maintenance as **₹14,000**. This contradicts the code (`help.js:23`) and current docs (`ADMIN_GUIDE.md`, `INSTALLATION_GUIDE.md`) which confirm **₹4,000**. The ₹14,000 figure is stale.

---

## 10. What is NOT supported

| Feature | Status |
|---|---|
| Online license verification | NOT FOUND (offline HMAC only) |
| License renewal / expiry alerts | NOT FOUND |
| Floating / multi-device license | NOT FOUND |
| License transfer between machines | NOT FOUND (manual: contact support) |
| Feature-locked licensing (tiered) | NOT FOUND |
| Subscription-based licensing | NOT FOUND (perpetual) |
| License blacklist / revocation | NOT FOUND |
| Auto-update | NOT FOUND |

---

## Confidence

| Rule | Confidence |
|---|---|
| 2-day trial | High |
| Machine-bound activation (HMAC-SHA256) | High |
| Registry backup of activation key | High |
| License check 5s timeout, fails open | High |
| ₹4,000 annual maintenance | High |
| ₹14,000 figure is stale | High |
| No online verification | High |
| No auto-update | High |
