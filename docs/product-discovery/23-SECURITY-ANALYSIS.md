# 23 — Security Analysis

**Confidence:** High (verified against `electron/main.js`, `electron/ipc/auth.js`, `electron/ipc/users.js`, `database/schema.js`, `electron/preload.js`)

> Source: `electron/main.js:4, 51-60, 108-109, 128-133`, `electron/ipc/auth.js:84-122`, `electron/ipc/users.js:7-90`, `database/schema.js:19`, `electron/preload.js`

---

## 1. Security posture summary

HotelBarDost is a **local-first desktop application** with a **moderate security posture**. It uses standard Electron security practices (contextIsolation, no nodeIntegration) but disables sandbox and webSecurity for compatibility. Authentication and authorization are enforced primarily at the UI layer, not at the IPC handler layer.

---

## 2. Findings by severity

### Medium severity

#### M1. PINs stored as plain text
> Source: `database/schema.js:19` (`pin TEXT`), `electron/ipc/auth.js:104-122`

```sql
pin TEXT  -- 4-digit PIN, stored as plain text
```

```javascript
// auth.js:104-122
if (user.pin !== pin) { ... }  // Plain text comparison
```

**Impact:** Anyone with DB file access can read all PINs.
**Recommendation:** Hash PINs with bcrypt (like passwords) or at least SHA-256.

#### M2. Sandbox disabled
> Source: `electron/main.js:4`

```javascript
app.commandLine.appendSwitch('no-sandbox')
```

**Impact:** Reduces renderer process isolation.
**Rationale:** Needed for sql.js WASM compatibility.
**Recommendation:** Investigate enabling sandbox with sql.js in main process only.

#### M3. webSecurity disabled
> Source: `electron/main.js:109`

```javascript
webPreferences: {
  contextIsolation: true,
  nodeIntegration: false,
  webSecurity: false,  // Disabled
  ...
}
```

**Impact:** Disables same-origin policy in renderer.
**Rationale:** Allows loading local resources (file://, data URLs for receipts).
**Recommendation:** Consider scoped exceptions rather than full disable.

#### M4. No server-side role verification in IPC handlers
> Source: `electron/ipc/users.js`, `electron/ipc/billing.js`, etc.

```javascript
// No check like: if (caller.role !== 'owner') return error
ipcMain.handle('users:add', async (_, data) => {
  // Directly creates user without verifying caller's role
})
```

**Impact:** If renderer is compromised (e.g., via DevTools), any authenticated user could call owner-only operations.
**Recommendation:** Pass user role/session token to handlers and verify.

### Low severity

#### L1. DevTools accessible in production
> Source: `electron/main.js:128-133`

```javascript
mainWindow.webContents.openDevTools()  // Called on dev, but Ctrl+Shift+I works in prod too
```

**Impact:** Users can inspect/modify renderer state, call `window.api.*` directly.
**Recommendation:** Disable DevTools in production builds.

#### L2. No password recovery (email-based)
> Source: Not found in `auth.js`

**Impact:** Forgotten password requires support contact.
**Recommendation:** Add owner-initiated password reset (already exists via Users screen).

#### L3. No audit log
> Source: Not found

**Impact:** No record of who did what (user changes, bill cancellations, stock adjustments).
**Recommendation:** Add audit_log table with user, action, timestamp, entity.

#### L4. Session timeout checked on navigation only
> Source: `src/App.jsx:67-70`

```javascript
useEffect(() => {
  // Checks isSessionValid() on route change
}, [location.pathname])
```

**Impact:** Session can remain active beyond timeout if user doesn't navigate.
**Recommendation:** Add periodic check (setInterval) or inactivity-based timeout.

#### L5. No password complexity requirements
> Source: `src/screens/Users.jsx`

- Min 6 characters (enforced in UI)
- No uppercase, lowercase, digit, special character requirements

**Recommendation:** Add configurable password policy.

#### L6. Generic error for invalid email/password
> Source: `electron/ipc/auth.js:84-102`

```javascript
// Same error for invalid email and invalid password
return { success: false, error: 'Invalid email or password' }
```

**Positive:** Prevents user enumeration. This is actually a security best practice.

---

## 3. Authentication security

### Password storage
> Source: `electron/ipc/auth.js:84-102`, `electron/ipc/users.js:7-90`

- **Algorithm:** bcrypt
- **Salt rounds:** 10
- **Implementation:** `bcryptjs` (pure JS, no native bindings)
- **Verification:** `bcrypt.compareSync(plain, hash)`
- **Positive:** Passwords are securely hashed

### PIN storage
- **Algorithm:** None (plain text)
- **Length:** 4 digits
- **Implementation:** Direct string comparison
- **Negative:** Not hashed, easily readable from DB

### Login attempt limiting
> Source: `src/screens/PinScreen.jsx`, `src/components/PinOverlay.jsx`

- PIN login: 5 attempts → 30 second lockout
- Password login: No rate limiting found (rely on bcrypt's slowness)

### Session management
> Source: `src/store/authStore.js:24-69`

- Session stored in localStorage (`samindra_session`)
- Contains: user object, expiresAt
- Default timeout: 24 hours (configurable)
- Validated on navigation (not continuously)
- Owner auto-login: separate token (`samindra_owner_autologin`)

---

## 4. Authorization security

### UI-layer enforcement
> Source: `src/components/Sidebar.jsx:76`, `src/App.jsx:160-175`

- Sidebar items hidden based on role
- RoleGuard on `/excise` route (owner, manager)
- AuthGuard on all authenticated routes

### IPC-layer enforcement
- **NOT FOUND:** No role verification in IPC handlers
- Any authenticated user can call any `window.api.*` method
- Authorization relies entirely on UI hiding

### Risk scenario
1. User with cashier role opens DevTools (Ctrl+Shift+I)
2. Runs in console: `await window.api.users.add({name:'Hacker', email:'h@x.com', password:'123456', role:'owner'})`
3. New owner user created — cashier has escalated privileges

**Mitigation:** Disable DevTools in production, add IPC handler role checks.

---

## 5. Data security

### At rest
- DB file: `%APPDATA%\samindra\samindra.db` — **unencrypted**
- Backups: Plain .db files in userData and Documents — **unencrypted**
- Registry: Activation key and settings in `HKCU\Software\SamindraPos` — **unencrypted**

### In transit
- **N/A** — No network communication (fully offline)

### Sensitive data exposure
- Passwords: bcrypt hashed (safe)
- PINs: Plain text (exposed)
- Customer names (Khata): Plain text (low sensitivity)
- GSTIN: Plain text (low sensitivity)
- Business info: Plain text (low sensitivity)

---

## 6. Dependency security

> Source: `package.json`

| Dependency | Security notes |
|---|---|
| `bcryptjs` | Pure JS bcrypt — no native vulnerabilities, but slower than node-bcrypt |
| `sql.js` | WASM SQLite — runs in main process, no network exposure |
| `electron` 28.3.3 | Check for known CVEs in Electron 28.x |
| `react` 18.2.0 | No known critical vulnerabilities |
| `dotenv` | Listed but unused — no risk |

**NOT FOUND:** No dependency audit config (npm audit, Snyk, Dependabot)
**NOT FOUND:** No SBOM (Software Bill of Materials)

---

## 7. Build security

> Source: `package.json:41-77`

- **Code signing:** NOT FOUND (no certificate config in electron-builder)
- **Installer integrity:** NSIS default (no custom integrity checks)
- **Update verification:** N/A (no auto-update)

**Impact:** Windows may show "Unknown Publisher" warning on install.
**Recommendation:** Add code signing certificate.

---

## 8. Network security

- **No network communication** — fully offline
- **No HTTP server** — no remote attack surface
- **No WebSocket** — no real-time communication
- **No cloud API calls** — no external dependencies

**Positive:** Minimal attack surface due to offline nature.

---

## 9. Security recommendations summary

| Priority | Recommendation | Effort |
|---|---|---|
| High | Hash PINs with bcrypt or SHA-256 | Low |
| High | Add role verification in IPC handlers | Medium |
| High | Disable DevTools in production | Low |
| Medium | Enable sandbox (investigate sql.js compatibility) | Medium |
| Medium | Add code signing for installer | Medium |
| Medium | Add audit log table | Medium |
| Low | Add periodic session timeout check | Low |
| Low | Add password complexity policy | Low |
| Low | Encrypt DB file at rest | High |
| Low | Add dependency audit to CI | Low |

---

## Confidence

| Finding | Confidence |
|---|---|
| PINs plain text | High |
| Sandbox disabled | High |
| webSecurity disabled | High |
| DevTools in production | High |
| No IPC role verification | High |
| Passwords bcrypt hashed | High |
| No audit log | High |
| No network communication | High |
| No code signing | High |
| Session checked on navigation only | High |
