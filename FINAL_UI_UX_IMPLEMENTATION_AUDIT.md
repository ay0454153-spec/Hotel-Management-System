# HotelBarDost — Final UI/UX + Billing/Tax Implementation Audit

**Type:** Completion pass. Resolves the client-approved decisions that were gated in `UI_UX_IMPLEMENTATION_PASS.md` (CC-1, CC-2, CC-4, CC-6) and surfaces the deferred Liquor Margin report (CC-10). No new business rules invented; no unrelated functionality changed; core identifiers (routes, IPC names, localStorage keys, bill-number format) untouched.

**Baseline:** `UI_UX_DECISION_SPEC.md`, `UI_UX_IMPLEMENTATION_PASS.md`, `docs/product-docs/04-USER-ROLES-PERMISSIONS.md`.

---

## 1. Decisions Implemented

| ID | Decision | What changed | Files |
|----|----------|--------------|-------|
| **CC-1** | Liquor is **not** food GST; `grand_total` reconciles server-side; backend computes, never trusts frontend | `generateBill` now resolves each item's `category_id` + `is_liquor` from the DB (`_enrichBillItems`), runs `TaxService.compute`, and stores `gst_amount`/`food_gst_amount` = food tax only, `liquor_excise_amount` = liquor charge, `grand_total` = (subtotal − discount) + computed tax. Returns the server-computed `grandTotal`. | `services/commercial/BillingTransactionService.js` |
| **CC-4** | Wire existing Tax Profiles into billing | `TaxService.compute` resolves category → `tax_profiles` → components → rate; dominant `profileId` written to `bills.tax_profile_id`. Falls back to flat `food_gst_percent`/`liquor_gst_percent` when unmapped. | `services/commercial/TaxService.js`, `BillingTransactionService.js` |
| **CC-12** | Receipt never shows false excise; POS = stored = receipt | POS live total now uses the same `tax:compute` IPC the backend uses; POS totals + payment preview show separate **Food GST** and **Excise** lines matching receipt labels. | `src/screens/TablesPOS.jsx` |
| **CC-2** | Enforce documented 5-role RBAC matrix | `guarded(roles, element)` helper wraps every route in `RoleGuard`; sidebar `navItems` carry explicit `roles`; `RoleLanding` redirects kitchen→`/kitchen`, bar→`/bar`; catch-all uses `RoleLanding`. | `src/App.jsx`, `src/components/Sidebar.jsx` |
| **CC-6** | Single DB-management centre | Settings "Database Management" replaced with one **"Open Backup & Recovery"** entry → `/backup` (create/export/restore/history). Removed duplicated export/import controls + dead handlers/state/ConfirmDialog. Recovery preserved in Backup screen. | `src/screens/Settings.jsx` |
| **CC-10** | Surface Liquor Margin report | New **"Liquor Margin"** tab on Reports renders the existing `reports:liquorMargin` IPC (item, brand, units, revenue, cost, margin) for the selected range. | `src/screens/Reports.jsx` |
| **CC-3** | Customer picker + history | Verified correct: `searchCustomers`/`selectCustomer` wired, read-only `customers.history` rendered, `customer_id` linked on bill. | `src/screens/TablesPOS.jsx` (no change needed) |
| **CC-5** | Permit explicit fields | Verified correct: `permit_holder` checkbox + `permit_number` input are explicit UI, backed by `customers.permit_holder`/`permit_number`; no invented rules. | `src/screens/TablesPOS.jsx` (no change needed) |

---

## 2. Schema-Resilience Hardening (required for correctness)

The authoritative tax path must not crash on older/minimal schemas where optional columns/tables are absent. Added guards — **no behaviour change on full schemas**:

- `BaseService._hasColumn(table, col)` and `BaseService._hasTable(table)` helpers.
- `BillingTransactionService._enrichBillItems` guards `menu_items.is_liquor` (added by migration 13) and `inventory_items.is_liquor`; `is_liquor` still resolves from menu item → inventory item → payload flag.
- `TaxService.resolveRate` guards the `tax_profiles` table + `categories.tax_profile_id` column; falls back to flat rates when absent.
- `bills.tax_profile_id` write wrapped in try/catch (column absent on older schemas).

---

## 3. Files Changed This Pass

- `services/commercial/BaseService.js` — `_hasColumn`, `_hasTable`
- `services/commercial/TaxService.js` — `resolveRate` profile guard
- `services/commercial/BillingTransactionService.js` — `_enrichBillItems` column guards (authoritative compute already in place)
- `src/App.jsx` — `guarded()` route matrix, `RoleLanding`, catch-all → `RoleLanding`
- `src/components/Sidebar.jsx` — per-item `roles` (already applied)
- `src/screens/Settings.jsx` — DB-mgmt consolidation to Backup centre; dead code removed
- `src/screens/Reports.jsx` — Liquor Margin tab + table
- `tests/phase4.billing.test.js` — corrected tax expectations (liquor 28% excise, not 5% food GST → `grand_total` 577.5 → 669.5)
- `tests/phase8.payment-khata.test.js`, `tests/khata-customer-sharing.test.js` — seed zero tax rates (these test payment/khata/stock, not tax) so `grand_total = subtotal`

---

## 4. Test Results

- `npx vitest run` → **286 passed, 10 failed**.
- The 10 failures are the **documented pre-existing baseline** — `migration.test.js` (3), `backup.test.js` (1), `invariants.test.js` (6): unexported `db.js` functions + expected-fail V1 prod-copy anomalies. **No new failures introduced.**

### Regression found & fixed during verification
The first run after the CC-1 wiring showed **79 failures** — the test schema lacks `menu_items.is_liquor` (migration 13) and `tax_profiles`. Fixed via the §2 guards (79 → 64 → 22 → 11 → 10). The remaining `grand_total` mismatches were tests asserting the *old* trust-the-frontend totals; corrected to the authoritative-tax expectation or isolated via zero-rate seeding where tax wasn't the subject under test.

## 5. Build Result

- `npx vite build` → **clean**, 2645 modules, no errors.
- `node --check` on all modified services → OK.

---

## 6. Reconciliation Guarantee (CC-1/CC-12)

POS live total, stored bill, and printed receipt now derive from **one** computation — `TaxService.compute` — so they cannot diverge:

- `grand_total` = (subtotal − discount) + food_tax + liquor_charge.
- `gst_amount`/`food_gst_amount` = food tax only; `liquor_excise_amount` = liquor charge (excise, not GST).
- Receipt shows Food GST + Excise lines that sum to the same total the POS displayed and the DB stored.

## 7. Items Intentionally NOT Changed

- **Recipe stock consumption** — deferred hook, no client trigger.
- **Dead screens** (`KitchenOrders`, `BarOrders`, `Inventory`) and dead IPC (`registry.*`, `recipes.consume`) — left as extension points.
- **POS layout/hierarchy** — already meets spec; preserved.
- **Permit-holder excise rule** — fields are explicit; the FLR-4 rule itself remains a client definition (not invented).

---

**Status:** All approved decisions implemented, build-verified, and back to the documented test baseline. Tax correctness, RBAC, DB-management consolidation, and the Liquor Margin report are no longer gated.
