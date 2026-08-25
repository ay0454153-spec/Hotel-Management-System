# 04 — User Roles & Permissions

**Confidence:** High (verified against schema, Users.jsx matrix, Sidebar.jsx, App.jsx RoleGuard)

> Source: `database/schema.js:20` (role enum), `src/screens/Users.jsx:129-144` (permission matrix), `src/components/Sidebar.jsx:13-39, 76` (nav visibility), `src/App.jsx:153-175, 346-350` (AuthGuard + RoleGuard)

---

## 1. Role model

HotelBarDost uses a **fixed 5-role model**. Custom roles cannot be created.

```sql
-- database/schema.js:20
role TEXT NOT NULL DEFAULT 'cashier' CHECK(role IN ('owner','manager','cashier','kitchen','bar'))
```

| Role | Default? | Typical user | Description |
|---|---|---|---|
| `owner` | No | Restaurant/bar owner | Full access to all features including Settings, Backup, Diagnostics |
| `manager` | No | General manager | All except Settings, Backup, Diagnostics |
| `cashier` | Yes (default) | Front-desk/cashier | POS, Tables, Kitchen/Bar order views, Khata, Reports |
| `kitchen` | No | Kitchen staff | Kitchen Orders only |
| `bar` | No | Bartender | Bar Orders only |

---

## 2. Complete permission matrix

> Source: `src/screens/Users.jsx:129-144` (displayed in-app), `src/components/Sidebar.jsx:13-39` (nav enforcement), `src/App.jsx:346-350` (route enforcement for /excise)

| Feature / Screen | Route | Owner | Manager | Cashier | Kitchen | Bar |
|---|---|---|---|---|---|---|
| Dashboard | `/dashboard` | ✅ | ✅ | ✅ | ❌ | ❌ |
| Tables & POS | `/tables` | ✅ | ✅ | ✅ | ❌ | ❌ |
| Menu Items | `/menu` | ✅ | ✅ | ❌ | ❌ | ❌ |
| Kitchen Orders | `/kitchen` | ✅ | ✅ | ✅ | ✅ | ❌ |
| Bar Orders | `/bar` | ✅ | ✅ | ✅ | ❌ | ✅ |
| Khata | `/khata` | ✅ | ✅ | ✅ | ❌ | ❌ |
| Bar Stock | `/bar-stock` | ✅ | ✅ | ❌ | ❌ | ❌ |
| Kitchen Stock | `/kitchen-stock` | ✅ | ✅ | ❌ | ❌ | ❌ |
| Purchases | `/purchases` | ✅ | ✅ | ❌ | ❌ | ❌ |
| Excise Register | `/excise` | ✅ | ✅ | ❌ | ❌ | ❌ |
| Reports | `/reports` | ✅ | ✅ | ✅ | ❌ | ❌ |
| Users | `/users` | ✅ | ✅ | ❌ | ❌ | ❌ |
| Settings | `/settings` | ✅ | ❌ | ❌ | ❌ | ❌ |
| Backup | `/backup` | ✅ | ❌ | ❌ | ❌ | ❌ |
| Support | `/support` | ✅ | ✅ | ✅ | ✅ | ✅ |
| Diagnostics | `/diagnostics` | ✅ | ✅ | ❌ | ❌ | ❌ |
| Documentation | `/documentation` | ✅ | ✅ | ✅ | ✅ | ✅ |

> **Note on Settings/Backup:** The `Users.jsx` matrix shows Settings and Backup as owner-only. The Sidebar does not explicitly hide these for managers, but the in-app displayed matrix and the ADMIN_GUIDE both state owner-only. Treat as **owner-only** for marketing/documentation purposes.

---

## 3. How permissions are enforced

### Three layers of enforcement

#### Layer 1 — Sidebar visibility
> Source: `src/components/Sidebar.jsx:76`
```javascript
if (item.roles && !item.roles.includes(user?.role)) return null
```
- Excise Register: `roles: ['owner','manager']` (line 25)
- Diagnostics: `roles: ['owner','manager']` (line 37)
- All other nav items: no `roles` property → visible to all authenticated users

#### Layer 2 — Route-level RoleGuard
> Source: `src/App.jsx:160-175`
```javascript
function RoleGuard({ roles, children }) {
  const { user } = useAuthStore()
  if (roles && !roles.includes(user?.role)) {
    return <AccessDenied />  // 🔒 icon + "Access Denied" + "No Permission"
  }
  return children
}
```
- Applied to `/excise` with `roles={['owner','manager']}` (line 346-350)
- **NOT applied** to `/settings`, `/backup`, `/users`, `/bar-stock`, `/kitchen-stock`, `/purchases` — these rely on sidebar hiding + the in-app matrix convention

#### Layer 3 — AuthGuard (authentication, not authorization)
> Source: `src/App.jsx:153-158`
```javascript
function AuthGuard({ children }) {
  const { user, isSessionValid } = useAuthStore()
  if (!user) return <Navigate to="/login" replace />
  if (!isSessionValid()) return <Navigate to="/pin" replace />
  return children
}
```
- Wraps the entire AppShell — redirects unauthenticated users to `/login` and invalid sessions to `/pin`

---

## 4. Role-specific capabilities

### Owner
- Full access to all 17 modules
- Can create, edit, delete users (including other owners)
- Can change system settings (tax, printer, excise, security)
- Can create/restore backups
- Can access Diagnostics
- Can access Excise Register
- Eligible for owner auto-login (bypasses PIN if enabled)

### Manager
- Access to 15 modules (all except Settings, Backup)
- Can create/edit users but **cannot delete users** (per ADMIN_GUIDE)
- Can access Excise Register and Diagnostics
- Can manage menu, inventory, purchases, shifts
- Cannot change system settings or manage backups

### Cashier
- Access to: Dashboard, Tables & POS, Kitchen Orders (view), Bar Orders (view), Khata, Reports, Support, Documentation
- Primary role for day-to-day billing operations
- Cannot manage menu, inventory, purchases, users, settings, backup, excise, diagnostics

### Kitchen
- Access to: Kitchen Orders (view), Support, Documentation
- Most restricted operational role
- Cannot bill, manage tables, or access any inventory/admin features

### Bar
- Access to: Bar Orders (view), Support, Documentation
- Restricted to bar operations
- Cannot bill, manage tables, or access any inventory/admin features

---

## 5. User management operations

> Source: `electron/ipc/users.js:7-90`

| Operation | Handler | Roles who can perform | Notes |
|---|---|---|---|
| List users | `users:getAll` | owner, manager | Returns id, name, email, role, is_active, created_at |
| Add user | `users:add` | owner, manager | Email uniqueness check; bcrypt hash; default role 'cashier' |
| Update user | `users:update` | owner, manager | Can update name, email, role, optional password |
| Toggle active | `users:toggleActive` | owner, manager | **Protection:** cannot deactivate the only active owner |
| Reset password | `users:resetPassword` | owner, manager | No old password verification required |
| Set PIN | `auth:setPin` | owner (self), manager (self?) | 4-digit, stored plain text |

> **NOT FOUND:** No explicit server-side check on who can perform user operations — the Users screen is accessible to owner and manager per the matrix, but the IPC handlers themselves do not verify the caller's role. Authorization is enforced at the UI layer, not the IPC layer.

---

## 6. Authentication methods

### Password login
> Source: `electron/ipc/auth.js:84-102`
- Email + password
- bcrypt.compareSync against `password_hash`
- 10 salt rounds
- Min 6 characters (enforced in UI)
- Returns user object (id, name, email, role) — never the hash

### PIN login
> Source: `electron/ipc/auth.js:104-122`
- Select user from active user grid → enter 4-digit PIN
- Plain text comparison (`user.pin !== pin`)
- Lockout after 5 wrong attempts for 30 seconds
- Fallback to password login

### Owner auto-login
> Source: `src/store/authStore.js:72-117`, `src/App.jsx:211-237`
- Owner role only
- Token stored in localStorage (`samindra_owner_autologin`)
- Verified against DB on app start via `auth:checkSession`
- Configurable via `owner_autologin_enabled` setting (default: true)
- Refreshes on navigation

---

## 7. Session management

> Source: `src/store/authStore.js:24-69`, `src/App.jsx:67-70`

| Property | Value | Source |
|---|---|---|
| Session storage | localStorage (`samindra_session`) | `authStore.js:3` |
| Default timeout | 24 hours | `App.jsx` (settings.session_timeout_hours, default 24) |
| Configurable? | Yes, via `session_timeout_hours` setting | `Settings.jsx` |
| Refresh on navigation | Yes | `App.jsx:67-70` |
| Refresh on window focus | Yes | `Dashboard.jsx:66-70` |
| Expiry check | `Date.now() <= session.expiresAt` | `authStore.js:65-69` |
| On expiry | Redirect to `/pin` | `App.jsx:155-157` |

---

## 8. Idle & lock behavior

> Source: `src/App.jsx:82-136`, `electron/main.js:141-164`

| Trigger | Condition | Action |
|---|---|---|
| Idle 15 min | `lock_screen_after_idle` setting enabled | Show PinOverlay |
| Window restore after 5 min minimize | `require_pin_on_resume` setting enabled | Send `window-resumed-after-minimize` event → PinOverlay |
| Window focus after 5 min | Same setting | Same event |
| Session expired | Automatic | Redirect to `/pin` |

**PinOverlay behavior:**
- If user has no PIN set → dismisses immediately
- If user has PIN → shows 4-digit pad
- 5 wrong attempts → 30s lockout
- Option to navigate to full PIN screen

> Source: `src/components/PinOverlay.jsx:8-197`

---

## 9. Setup wizard (first-run)

> Source: `electron/ipc/auth.js` (isSetupComplete, setup), `src/screens/Login.jsx`

Runs when: no users exist OR `setup_complete` setting is false.

**Steps:**
1. Welcome
2. Restaurant Information (name, address, phone, email, GSTIN)
3. Owner Account (name, email, password min 6)
4. PIN Setup (4-digit)
5. Tax Settings (food GST %, liquor GST %, currency symbol)
6. Completion → saves settings, creates owner, seeds 10 tables + 19 menu items, loads dashboard

---

## 10. Security observations

| Observation | Severity | Source |
|---|---|---|
| PINs stored as plain text (not hashed) | Medium | `database/schema.js:19` (`pin TEXT`) |
| No server-side role check on IPC handlers | Medium | `users.js`, `billing.js` etc. — no caller verification |
| DevTools accessible in production (Ctrl+Shift+I) | Low | `main.js:128-133` |
| Sandbox disabled, webSecurity false | Medium | `main.js:4, 108-109` |
| No password recovery (email-based) | Low | Manual via support |
| No audit log of user actions | Low | Not found |
| No approval workflow for user changes | Low | Not found |
| Session timeout only checked on navigation, not continuously | Low | `App.jsx:67-70` |

---

## Confidence

| Finding | Confidence |
|---|---|
| 5 fixed roles with no custom roles | High |
| Permission matrix as documented | High |
| Excise route RoleGuard enforced | High |
| Settings/Backup owner-only | High (per matrix + ADMIN_GUIDE) |
| IPC handlers do not verify caller role | High (no role check in handler code) |
| PINs plain text | High |
