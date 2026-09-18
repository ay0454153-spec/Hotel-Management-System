# PHASE 0.1 — Repository Baseline

> Read-only baseline. No files modified. No packages installed.

## Git

- **Branch:** `main`
- **Repository root:** `C:\Projects\Hotel bar dost\hotelbardost-app`
- **Untracked files:** `AUDIT/`, `docs/V2_FOUNDATION_VERIFICATION.md`
- **Status:** working tree contains only the two untracked items above; no staged changes.

## Package / Lockfiles

- **package.json:** `c:\Projects\Hotel bar dost\hotelbardost-app\package.json`
- **package-lock.json:** not present
- **yarn.lock:** not present
- **node_modules:** not present (verified `Test-Path` = False)

This is a hard Phase-0 blocker for any DB or runtime code execution, including tests and the read-only DB analyzer.

## Runtime Versions

| Component | Version | Source |
|-----------|---------|--------|
| Electron | `^28.3.3` | `package.json:34` |
| React | `^18.2.0` | `package.json:21` |
| React DOM | `^18.2.0` | `package.json:22` |
| React Router | `^6.22.3` | `package.json:23` |
| Vite | `^5.2.10` | `package.json:38` |
| sql.js | `^1.8.0` | `package.json:25` |
| Zustand | `^4.5.2` | `package.json:26` |
| Tailwind CSS | `^3.4.3` | `package.json:37` |
| bcryptjs | `^2.4.3` | `package.json:17` |
| electron-builder | `^24.13.3` | `package.json:35` |
| recharts | `^2.12.3` | `package.json:24` |
| lucide-react | `^0.368.0` | `package.json:20` |

## Scripts

From `package.json:8-15`:

- `dev` — concurrently vite + electron
- `dev:vite` — `vite --strictPort`
- `dev:electron` — `wait-on tcp:5173 && npm run electron`
- `build` — `cross-env NODE_ENV=production vite build && electron-builder`
- `electron` — `run-electron.bat .`
- `vite` — `vite`

**No `test` script exists.**

## Test Infrastructure

- `tests/backup.test.js` — skeleton, does not run
- `tests/corruption.test.js` — skeleton, does not run
- `tests/migration.test.js` — skeleton, does not run
- No test runner installed (Vitest/Jest/Mocha).

## Application Packaging

- `appId`: `samindra` (`package.json:42`)
- `productName`: `HotelBarDost` (`package.json:43`)
- `main`: `electron/main.js` (`package.json:5`)
- Build target: `nsis` Windows installer
- `asarUnpack`: `node_modules/sql.js/dist/*.wasm`, `*.js`
- `extraResources`: copies `dist` to resources
- `deleteAppDataOnUninstall: false`

## Database Initialization

- **DB file:** `%APPDATA%\samindra\samindra.db` (`database/db.js:44-54`)
- **DB engine:** `sql.js` (`database/db.js:5`)
- **Migrations:** 16 versioned migrations in `database/db.js:104-533`
- **Schema file:** `database/schema.js`
- **Persistence:** full in-memory DB `export()` saved to `samindra.db` (`database/db.js:1093-1104`)
- **FK enforcement:** `PRAGMA foreign_keys = ON` (`database/schema.js:6`, `database/db.js:822`)

## Backup Initialization

- Auto-backup on startup if >24h (`database/db.js:1008-1084`)
- Manual backup in `electron/ipc/backup.js:23-84`
- Shift-close backup in `electron/ipc/shifts.js:60-111`
- Backup validation before creation (`database/db.js:742-743`)
- Backup rotation (`database/db.js:1248-1254`)
- Corruption handling: preserve corrupted DB, restore from backup (`database/db.js:740-820`)

## Preload IPC Exposure

- **File:** `electron/preload.js`
- Exposes `window.api` with namespaces:
  `auth`, `users`, `menu`, `tables`, `orders`, `billing`, `inventory`, `purchases`, `reports`, `settings`, `backup`, `shifts`, `excise`, `license`, `registry`, `help`
- No role validation in preload.

## Main-Process IPC Registration

- **File:** `electron/main.js`
- Handlers registered at `electron/main.js:66-80`:
  `auth`, `users`, `menu`, `tables`, `orders`, `billing`, `inventory`, `purchases`, `reports`, `settings`, `backup`, `shifts`, `excise`, `license`, `help`

## Authentication / Session Flow

- `auth:login` — `electron/ipc/auth.js:74-103` (bcrypt)
- `auth:loginWithPin` — `electron/ipc/auth.js:105-122` (plaintext `pin`)
- `auth:setup` — `electron/ipc/auth.js:12-73`
- `auth:setPin` — `electron/ipc/auth.js:124-137` (plaintext)
- `authStore` — `src/store/authStore.js` (`localStorage`)
- No main-process session tokens or IPC role checks.

## Billing Flow

- `billing:generateBill` — `electron/ipc/billing.js:11-324`
- `billing:completePayment` — `electron/ipc/billing.js:417-618`
- `billing:cancelBill` — `electron/ipc/billing.js:1475-1541`
- `billing:printBill` / `printBillInternal` — `electron/ipc/billing.js:326-414`, `749-840`
- `billing:getKitchenHistory` / `getBarHistory` — `electron/ipc/billing.js` (bill history split by `is_liquor`)

## Inventory Flow

- `inventory:add` — `electron/ipc/inventory.js:31-48`
- `inventory:update` — `electron/ipc/inventory.js:52-82`
- `inventory:delete` — `electron/ipc/inventory.js:84-93`
- `inventory:adjust` — `electron/ipc/inventory.js:95-165`
- `inventory:issueToCounter` — `electron/ipc/inventory.js:206-264`
- `inventory:returnToStore` — `electron/ipc/inventory.js:270-329`
- `inventory:getAll` / `getByCategory` / `getLowStock` / `getStockMovements` — `electron/ipc/inventory.js` remainder

## Purchase Flow

- `purchases:create` — `electron/ipc/purchases.js:23-91`
- `purchases:updateStatus` — `electron/ipc/purchases.js:141-174`
- `purchases:updateTp` — `electron/ipc/purchases.js:192-198`
- `purchases:delete` — `electron/ipc/purchases.js:181-190`

## Excise Flow

- `excise:getDailyRegister` — `electron/ipc/excise.js:31-250`
- `excise:getMonthlyStatement` — `electron/ipc/excise.js:252-390`
- `excise:exportDailyPDF` — `electron/ipc/excise.js:610-700`
- `excise:exportMonthlyPDF` — `electron/ipc/excise.js:700-840`
- Sales breakdown currently joins `bar_orders` / `bar_order_items` (`excise.js:204-219`), not `bills`.

## KOT / Bar

- `kot:create` — `electron/ipc/kot.js:47-79`
- `kot:updateStatus` — `electron/ipc/kot.js:137-189`
- `bar:create` — `electron/ipc/bar.js:6-78`
- `bar:updateStatus` — `electron/ipc/bar.js:137-223`
- **Not called from renderer** (grep for `window.api.kot.create` / `window.api.bar.create` returned no results).
