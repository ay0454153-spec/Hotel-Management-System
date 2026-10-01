# DATA RESET + DISCREET NON-TP TOGGLE — PLAN & AUDIT

**Status**: plan only — no code written. Read-only audit verified against `database/schema.js`, `electron/ipc/*`, `src/components/AboutDialog.jsx`, `src/App.jsx`.

---

## PART A — Discreet Non-TP toggle

### Problem
The Settings → "Data Visibility" card is too loud: a titled section, an icon, a `Hidden`/`Visible` chip, and a sentence that literally explains what it hides. Anyone who opens Settings learns the feature exists.

### Goal
One invisible entry point. No description, no label anywhere a staff member can stumble on. Owner knows where it is; nobody else should ever see it.

### Options audited

| Option | Where | Discretion | Owner effort | Notes |
|---|---|---|---|---|
| **A. About-dialog easter egg** (recommended) | App menu → Help → About → click the version number **7 times** → owner PIN modal → toggle | **Total** — zero UI affordance, zero text, invisible to staff who open About | 7 clicks + PIN | Standard software pattern (Android developer options). `AboutDialog.jsx` already exists, opens via `window.api.onShowAboutDialog` in `App.jsx:46-59`, `aboutInfo.version` already rendered at `AboutDialog.jsx:68`. |
| B. Hidden strip in Settings | Bottom of Settings page, unlabeled clickable area | Medium — still on a known screen; a curious owner-of-record click could hit it | 1 click + PIN | Cheaper but leaks location. |
| C. Keyboard chord | Type a sequence (e.g. `n`, `t`, `p`) on the Dashboard | High, but fragile — keyboard layouts, accidental triggers, no discoverable path if owner forgets | chord + PIN | Rejected — undiscoverable and error-prone. |

### Spec (Option A)

- **Remove** the entire `Data Visibility` `Section` from `src/screens/Settings.jsx` (~lines 362-386) and its `Visible`/`Hidden` chip, `Hide`/`Show` button, and description text.
- **Keep** the PIN modal machinery — move it into `AboutDialog.jsx` (or a shared `OwnerPinModal`).
- **Trigger**: `aboutInfo.version` text gets an `onClick` counter — 7 clicks within ~3 s opens the PIN modal. Counter resets on close/timeout. No visual change on clicks 1-6 (or a sub-perceptible toast "..." — decide; recommend nothing).
- **Post-PIN UI**: a bare modal — title `Advanced`, one unlabeled-looking row: `Purchase history mode` with the `Visible`/`Hidden` chip + toggle button. Words "TP"/"direct"/"excise" never appear. Minimal = the point.
- **Backend unchanged**: `settings:setNonTpHidden` already verifies owner PIN server-side + throttles. The renderer change is pure relocation — **no IPC, no preload, no schema work**.
- **Status check**: owner sees the chip only after PIN. No indicator anywhere else (already true).

### Files touched (Part A, when approved)
- `src/screens/Settings.jsx` — delete the section (~25 lines), drop unused `EyeOff`/`Lock`/`ntpPin*` state if not reused.
- `src/components/AboutDialog.jsx` — add tap-counter on version + PIN modal + toggle row.
- Nothing else.

---

## PART B — Selective data reset ("which data they want to delete or zero")

### What exists today
- **No reset machinery anywhere.** `license.js` only protects the *trial* against DB deletion (registry install-date). `inventory:zeroAll` zeroes liquor stock quantities only. Nothing wipes bills/khata/users/expenses.
- FKs are declared with `ON DELETE CASCADE` from `orders` → `order_items`, `kot_tickets`, `kot_items`, `bar_orders`, `bar_order_items`, and from `purchases` → `purchase_items` (`schema.js:100-174, 284`). `PRAGMA foreign_keys=ON` is in `SCHEMA` (`schema.js:6`).
- `stock_movements` link to sales/purchases only through free-text `reference_type` + `reference_id` + `purchase_item_id` — **no FK to bills/orders** (`schema.js:222-237`).

### The excise trap (why purchases/stock can NEVER be in scope)
`ExciseReportService` replays `stock_movements` and resolves each `in` movement's purchase via `purchase_item_id` → `purchase_items` → `purchases.excise_exempt` to decide if a receipt was excise-tracked.

- **Delete `purchases`/`purchase_items`** → every purchase-linked `in` movement loses its lookup → reclassified as **exempt** → the excise register silently rewrites history (receipts vanish). **Never offer.**
- **Delete `bills`/`orders` only, keep `stock_movements`** → register stays perfectly consistent (movements are the register's source of truth; `reference_id` dangling is harmless — no FK). Physical stock numbers also stay honest. **This is the correct split.**
- **Optional "also wipe stock_movements"** → destroys the excise register entirely. Only acceptable as a deliberate "full history wipe" variant paired with a stock recount. Red-flagged option, default off.

### Live data audit — `clients\prince\samindra.db` (2026-09-30, read-only)

| Scope | Live rows | Notes |
|---|---|---|
| **Bills & sales** | 6 bills (all paid, ₹2,440) · 17 bill_items · 5 payments · 4 bill_sequences | 1 bill still `khata_status='pending'`. |
| **Orders & KOT** | 9 orders (**3 still `open`**, 6 paid) · 23 order_items · 1 KOT + 5 kot_items | Open-order warning needed in confirm UI. |
| **Customers & khata** | 43 customers · 0 groups · ₹0 outstanding | 43 likely imported/seed — prime cleanup target. |
| **Expenses** | **table doesn't exist** — prince DB is < schema v36 | Scope must no-op gracefully on missing tables (`sqlite_master` check). |
| **Shifts** | 5 shifts — **all 5 still open** | Probably seed stubs. |
| **Staff users** | 0 non-owner (only `aa` owner) | Option stays for other clients; here it deletes nothing. |
| **Table layout** | 15 tables, all `Ground Floor` | Seeded default grid — client never customized. |
| Never-touch | 105 inventory (all liquor) · 9 stock_movements (all `reference_type='bill'`) · 0 purchases · 229 menu_items · 40 settings | `hide_non_tp` key absent — predates the feature; treated as `false`. |

### Proposed scope groups (checkboxes)

| Scope | Tables deleted | Effect |
|---|---|---|
| **Bills & sales history** | `bill_items`, `bills`, `payments`, `legacy_payment_reviews`, `legacy_anomalies` | Sales history, receipts, payment records gone. Orders untouched unless next scope picked. |
| **Orders & KOT** | `orders` (cascades `order_items`, `kot_tickets`, `kot_items`, `bar_orders`, `bar_order_items`) | Full operational wipe — POS starts empty, no open/billed orders. |
| **Customers & khata** | `customers`, `customer_groups` | Khata list cleared. (Bills' `khata_customer_name` is stored as text — survives; wipe bills first if both wanted.) |
| **Expenses** | `expenses` (keep `expense_categories` seeds) — **skip silently if table missing** | Money-out register cleared. |
| **Shifts** | `shifts` | Day-close history cleared. (`expenses.shift_id` is `SET NULL` — safe.) |
| **Staff users** | `users WHERE role <> 'owner'` | All non-owner logins removed; owners keep access. |
| **Table layout** | `tables` | Optional — re-seeds nothing; user re-adds layouts. (Decide: include or leave out.) |

**Numbering sub-option** (inside Bills scope): `DELETE FROM bill_sequences` + `sqlite_sequence` reset for `bills`/`orders` → bill numbers restart from `settings.bill_starting_number`. Unchecked = numbering continues.

### Never-offer list (hard-coded exclusion, not even shown)
`inventory_items`, `stock_movements` (except the red variant), `purchases`, `purchase_items`, `suppliers`, `menu_items`, `menu_item_prices`, `categories`, `recipes`, `recipe_ingredients`, `tax_profiles`, `tax_profile_components`, `settings`, `scm_code_map`, `expense_categories`, `schema_version`, `users WHERE role='owner'`, license/activation (registry, not DB).

### Safety contract (all enforced main-process, never renderer-trusted)
1. **New IPC** `admin:resetData({ pin, scopes[], restartNumbering })` — reuses the same owner-PIN verify + 5-attempt/30s throttle as `settings:setNonTpHidden` (extract shared `verifyOwnerPin` helper).
2. **Mandatory auto-backup first** — call the existing per-client backup path (`backup:create` machinery → `backups/` next to the DB) before any DELETE. No backup = no reset, no bypass flag.
3. **Single transaction** — all deletes in FK-safe order, `saveDb()` once at end.
4. **Double confirm** in UI: owner PIN + typed `RESET` (or bill count recap "This will delete N bills, M orders…").
5. **Result summary** — return per-table deleted counts; toast + console log.
6. **Generic-setter-style guard**: the IPC validates `scopes` against a whitelist — unknown scope strings are rejected, not ignored.

### UI placement
`/backup` screen (owner-only already, houses Backup & Recovery + Database Management) → new **"Reset Center"** section at the bottom, behind a collapsed/expander or a small `Danger zone` row. Checkbox groups above, one red button. Fits the existing "scary data ops live here" mental model and stays off Settings entirely.

### Open questions for you
1. **Purchases**: confirmed excluded? (Deleting them corrupts the excise register — recommend never offering; if you want "start fully fresh," the honest path is a fresh DB/client folder.)
2. **Table layout** scope: include, or leave tables alone?
3. **`stock_movements` red variant**: offer "wipe stock history too (destroys excise register)" as a separate danger toggle, or keep movements always?
4. Non-TP trigger: **About → tap version 7×** approved, or prefer option B/C?

### Recommended build order (when approved)
1. Remove Settings card → move PIN modal + trigger into `AboutDialog` (small, zero-risk).
2. `verifyOwnerPin` extraction + `admin:resetData` + scope whitelist + forced backup.
3. `/backup` Reset Center UI + double-confirm.
4. Verifier script (extend `scripts/_verify-*.js` pattern): in-memory DB, seed rows, run each scope, assert counts + FK integrity + settings/inventory/purchases untouched.
