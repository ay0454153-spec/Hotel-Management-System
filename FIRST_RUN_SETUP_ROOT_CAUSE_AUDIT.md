# HotelBarDost First-Run / New Device Root Cause Audit

ROOT CAUSE:
The installer shipped a pre-seeded database (`resources/seed/samindra.db`) containing `settings.setup_complete='true'` and an existing owner account, so `auth:isSetupComplete` short-circuits the first-run wizard and the app goes straight to PIN/Sign-In for an account the client never created.

EXPECTED:
Fresh install → Activation/Trial screen (Machine ID) → `setup_complete` absent/false → SetupWizard (restaurant → owner account → PIN → tax) → Dashboard.

ACTUAL:
Fresh install → Activation/Trial screen (the "New Device" screen — it shows a Machine ID and asks for an activation key) → `setup_complete='true'` from the bundled seed → PinScreen / Sign-In for the seeded owner account.

FIX REQUIRED:
Ship a sanitized seed (no `users` rows, no `setup_complete` key) — already true in the current repo seed — and ensure the client receives an installer built from it; conceptually, `setup_complete` should be derived from "users exist" rather than trusted from a bundled flag.

CONFIDENCE:
HIGH (mechanism fully traced; the only assumption is which installer build the client received — see §12).

---

## 1. Executive Summary

The application has a correct first-run implementation: a 6-step `SetupWizard` in `src/screens/Login.jsx` that creates the owner account and sets `setup_complete='true'`. It is bypassed whenever `settings.setup_complete === 'true'` OR when any active user exists.

The bundled seed database that ships inside the installer (`resources/seed/samindra.db`, packaged via `extraResources` in `package.json` and copied to `%APPDATA%\samindra\samindra.db` on first launch by `database/db.js:initDb`) previously contained a fully-set-up production state: `setup_complete='true'`, `restaurant_name='HOTEL DEEPALI'`, and one owner user. A client installing that build gets a database that already claims setup is done — so the app shows PIN/Sign-In, not the wizard.

The "New Device" screen is the `Activation` screen (`src/screens/Activation.jsx`): it displays "Your Machine ID" and asks the client to send it via WhatsApp for an activation key. There is no literal "New Device" string anywhere in the codebase — this is licensing, not account setup, and it behaves correctly.

The **current** repo seed is already sanitized (`users: []`, no `setup_complete` key) — verified 2026-09-22. Installers built from commit `b9b798b` onward produce the correct wizard flow.

## 2. Expected First-Run Flow

From the code (source of truth):

```
Fresh install
→ electron/main.js: app.setName('samindra') → initDb()
→ database/db.js:initDb — no %APPDATA%\samindra\samindra.db
   → copy bundled seed resources/seed/samindra.db → userData
   → INSERT OR IGNORE default settings (incl. setup_complete='false')
   → runAutoSeed() (menu seed only; no users)
→ Renderer AppLoader (src/App.jsx:206-311)
   1. license.getStatus() — fail-CLOSED on timeout (5s → 'expired')
   2. if not 'activated' → <Activation> screen (trial allowed via "Continue Trial")
   3. owner autologin token (localStorage samindra_owner_autologin) → checkSession
   4. saved session (localStorage samindra_session) → checkSession
   5. auth.isSetupComplete() → settings.setup_complete === 'true'
      → backup check: if flag false but users exist → treat as complete
   6. setupComplete → showPinScreen → /pin (PinScreen) or /login (Sign In)
      !setupComplete → /login → <SetupWizard> (6 steps)
→ SetupWizard finish → auth:setup → creates owner user + setup_complete='true'
→ Dashboard
```

## 3. Actual Startup Flow (client machine, old-seed build)

```
Install → first launch
→ initDb: no existing DB → bundled seed copied verbatim
→ seed already has setup_complete='true' + owner user 'aa' + restaurant_name='HOTEL DEEPALI'
→ INSERT OR IGNORE preserves the seeded 'true' (db.js:1241 — never overwrites)
→ license.getStatus → no activation_key, no install_date → install_date=today → status 'trial'
→ AppLoader: licenseValid=false → <Activation> ("Your Machine ID" — client's "New Device")
→ Continue Trial / Activate → init continues
→ no autologin/session on a fresh machine
→ isSetupComplete() → TRUE (seeded flag)
→ setShowPinScreen(true) → /pin → PinScreen shows seeded owner 'aa'
→ "Login with Password" → Sign In form — client has no credentials
```

## 4. Routing/Auth Flow

- `AuthGuard` (`App.jsx:159-164`): `!user` → `/login`; session expired → `/pin`.
- `RoleLanding` (`App.jsx:185-189`): kitchen→/kitchen, bar→/bar, else /dashboard.
- `/login` route (`App.jsx:355`): `<Login isSetup={isSetup || skipSetup}>` — `Login` renders `SetupWizard` when `isSetup` is falsy (`Login.jsx:322`), else the Sign-In form.
- Wildcard route (`App.jsx:382-388`): `isSetup===false` → `/login`; `showPinScreen` → `/pin`; else `RoleLanding`.
- The exact branch that produces "Sign In" instead of "Setup": `App.jsx:282-303` — `setupComplete` true ⇒ `setShowPinScreen(true)` ⇒ `/pin` (staff tiles + "Login with Password"), and `isSetup=true` ⇒ `/login` renders the Sign-In form, never the wizard.

## 5. Database Initialization

- `app.setName('samindra')` (`main.js:40`) → userData = `%APPDATA%\samindra\`; DB at `%APPDATA%\samindra\samindra.db`.
- `initDb` (`db.js`): if DB file absent → copy `process.resourcesPath/seed/samindra.db` (packaged) or `resources/seed/samindra.db` (dev). Existing userData DB always wins — reinstall over an existing DB keeps the old DB entirely.
- Defaults use `INSERT OR IGNORE` (`db.js:1241-1278`) — a seeded `setup_complete='true'` is **preserved**, never reset.
- `runAutoSeed` (`db.js:882+`) seeds menu/catalog only when `menu_items` is empty — never creates users.
- Fresh-DB expected state: `users` = 0 rows; `settings.setup_complete` = `'false'` (default insert); no `activation_key`; `install_date` written on first `license:getStatus`.

## 6. LocalStorage / Session State

Keys (`src/store/authStore.js:3-5`): `samindra_session`, `samindra_owner_autologin`, `samindra_last_activity`. All are per-machine localStorage — a fresh client machine has none, so neither autologin nor session restore can fire. Not a factor on a genuinely new device. (On a reused/test machine, a stale `samindra_owner_autologin` could auto-login as owner — worth noting but not this case.)

## 7. Activation / Trial Flow

- `license:getStatus` (`electron/ipc/license.js:113-254`): checks `activation_key` in settings → registry backup → trial window from `install_date` (DB + `HKCU\Software\SamindraPos\TrialInstallDate`, earliest wins) → `last_seen_date` clock-rollback guard → returns `activated | trial | expired`.
- `license:activate` (`license.js:256-291`): validates HMAC key against machine ID, writes `settings.activation_key` + registry backup. **Never touches `setup_complete` or `users`** — activation is NOT coupled to auth. Scenarios A–J from the brief: none apply; activation cannot mark a device "registered" in any auth sense.
- Trial = 7 days (`TRIAL_DAYS`, `license.js:8`). `Continue Trial` calls `onActivated()` → `licenseValid=true` → init proceeds.

## 8. Machine ID / Device Flow

`electron/utils/machineId.js`: machine ID = hash of hardware identifiers; activation key = HMAC-SHA256(machineId, APP_SECRET). No "device registration" concept exists — the machine ID is only shown on the Activation screen for key generation. "New Device" = this screen.

## 9. Installer / Packaged App Flow

- `package.json` build config ships `resources/seed/samindra.db` as `extraResources` → `dist-electron/win-unpacked/resources/seed/samindra.db` → inside the NSIS installer.
- Whatever state the seed file is in at build time is what every client machine inherits on first launch. The pre-`b9b798b` seed contained a complete HOTEL DEEPALI production setup (owner user, `setup_complete='true'`, 776 menu items, `restaurant_name='HOTEL DEEPALI'`).
- NSIS: `oneClick=false, perMachine=false` — standard install; no post-install scripts that touch auth state. Uninstall does not remove `%APPDATA%\samindra\` (data persists across reinstalls by design).

## 10. Development vs Production Differences

- Dev (`app.isPackaged` false) reads `resources/seed/samindra.db` from the repo — same file, same behavior. No NODE_ENV branches affect setup/auth routing.
- The only env difference: dev machines typically already have `%APPDATA%\samindra\samindra.db`, so the seed-copy branch never runs — which is exactly why this bug is invisible in development and only appears on a truly fresh machine.

## 11. Exact Condition Causing Login/New Device Screen

| FILE | FUNCTION | LINE | CONDITION | RESULT |
|---|---|---|---|---|
| `database/db.js` | `initDb` | ~seed-copy branch | `!fs.existsSync(dbPath)` && bundled seed exists | Pre-seeded DB (with `setup_complete='true'` + owner) becomes the client's DB |
| `database/db.js` | defaults insert | 1241 | `INSERT OR IGNORE` | Seeded `setup_complete='true'` preserved |
| `electron/ipc/auth.js` | `auth:isSetupComplete` | 7-15 | `value === 'true'` | Returns `true` on fresh install |
| `src/App.jsx` | `AppLoader.init` | 282-303 | `setupComplete === true` | `setShowPinScreen(true)` → `/pin`; `isSetup=true` → `/login` = Sign-In form |
| `src/screens/Login.jsx` | `Login` | 322 | `isSetup` truthy | SetupWizard skipped; Sign-In rendered |
| `src/App.jsx` | `AppLoader.init` | 230-231, 325-327 | `licenseStatus.status !== 'activated'` | `<Activation>` shown first — the "New Device" screen (expected) |

## 12. Reproduction Conditions

The symptom requires **one** of:

1. **Installer built from a seed containing `setup_complete='true'` + users** (any build before commit `b9b798b`, 2026-09-21 23:01). Fresh machine → Activation → PIN/Sign-In for seeded owner. ← matches the report exactly.
2. **Reinstall/machine where `%APPDATA%\samindra\samindra.db` already exists** from a prior install — seed copy skipped, old DB (with users + setup_complete) reused → Sign-In. Expected persistence, but looks like "new device treated as existing".
3. **Stale `HKCU\Software\SamindraPos` registry settings** + a manual `registry:restoreSettings` call could resurrect `SetupComplete='true'` — but nothing calls restore automatically at startup (verified: no renderer/main callers), so this is latent, not active.

Cannot reproduce with the current repo seed: `users` is empty and `setup_complete` is absent → `isSetupComplete` → false → backup check finds 0 users → `SetupWizard` shows correctly.

## 13. Root Cause Classification

**B. PACKAGING / INSTALLER ISSUE** — the installer shipped a database containing completed-setup state (`setup_complete='true'` + an owner account). The auth/routing code behaved exactly as written; the data it was handed was wrong.

Secondary observation (not the cause): the "New Device" impression is the Activation screen — expected licensing step, correctly decoupled from account setup.

## 14. Evidence

- `src/App.jsx:218-311` — startup order: license → autologin → session → `isSetupComplete` → pin/login vs wizard.
- `src/App.jsx:355` — `/login` renders `Login` with `isSetup`; `Login.jsx:322` — `!isSetup` → `SetupWizard`.
- `electron/ipc/auth.js:7-15` — `isSetupComplete` = `settings.setup_complete === 'true'`; `auth.js:61` — only `auth:setup` sets it `'true'`.
- `database/db.js` — seed copy on missing DB; `INSERT OR IGNORE` defaults (1241); `runAutoSeed` never creates users.
- `electron/ipc/license.js:256-291` — activate writes `activation_key` only.
- `src/screens/Activation.jsx:185-252` — "Your Machine ID … send via WhatsApp" = the "New Device" screen.
- Seed inspection (2026-09-22): current `resources/seed/samindra.db` → `users: []`, no `setup_complete` key. Earlier seed (pre-`b9b798b`) → owner `aa`, `setup_complete='true'`, `restaurant_name='HOTEL DEEPALI'`.
- `git log` — seed last modified in `b9b798b` (2026-09-21); installers built 22:39+ contain the sanitized seed.

## 15. Recommended Fix (conceptual — NO CODE)

- Ensure every shipped installer is built from the sanitized seed (no `users`, no `setup_complete`) — current repo state already satisfies this; the client needs the latest `HotelBarDost Setup 1.0.0.exe` (built 2026-09-21 22:39 or later), not an older build.
- For the already-affected client machine: the remediation is a data/state decision (e.g., clearing the stale DB so the wizard runs, or handing over the seeded account) — to be decided after review; not prescribed here.
- Conceptually, first-run detection should not trust a bundled `setup_complete` flag — deriving "setup done" from `users` existence (the backup check already does this in one direction) would make a seeded flag harmless.
- Optionally: NSIS `deleteAppDataOnUninstall` or a first-run "start fresh" affordance would cover the reinstall-over-old-DB path.

## 16. Risk Assessment

- Shipping the sanitized seed: low risk — wizard runs, client creates their own owner; menu/catalog data still seeds.
- Changing `isSetupComplete` semantics: low-medium — must keep the "users exist ⇒ complete" backup check to avoid re-running setup on existing installs.
- Client data: the seeded owner account on the client's machine is unusable to them (unknown credentials) — any remediation that deletes the DB loses nothing the client entered (they never got past Sign-In).

## 17. What Must NOT Be Changed

- `license:getStatus` / `license:activate` / trial + registry backup logic — correct and unrelated.
- `machineId.js` / `APP_SECRET` — do not touch; invalidates issued keys.
- `auth:setup` owner-creation flow — correct.
- The `%APPDATA%\samindra\` path and `app.setName('samindra')` — changing strands existing installs.
- Auto-backup/restore machinery in `db.js`/`main.js` — unrelated to this issue.
- The client's existing `%APPDATA%\samindra\samindra.db` — no resets without an explicit decision.
