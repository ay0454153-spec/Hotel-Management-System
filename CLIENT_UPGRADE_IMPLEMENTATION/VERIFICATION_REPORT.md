# VERIFICATION REPORT — Client Upgrade

Date: 2026-09-17. Branch: `client-upgrade`.

## Test baseline

| Metric | Baseline | After changes | Result |
|---|---|---|---|
| `npx vitest run` | 190 passed / 10 failed | **190 passed / 10 failed** | ✅ No regressions |

The 10 failures are the pre-existing known set (`invariants.test.js` ×6, `migration.test.js` ×3, `backup.test.js` ×1) — unchanged.

During implementation the suite briefly regressed to 180/20, traced to two `schema.js` issues introduced while adding migration-22 parity: a duplicated `case_size/mrp/abv_percent/scm_item_code` block and a `orders.status` CHECK that had dropped `'paid'`. Both fixed; baseline restored.

## Module load checks

```
node -e "require('./database/schema.js'); require('./database/db.js');
require('./electron/ipc/excise.js'); require('./electron/ipc/orders.js');
require('./electron/ipc/purchases.js')"   → all modules load OK
```

`esbuild` bundle of `TablesPOS.jsx` → clean (266.8kb, no errors).

## Feature verification (evidence-traced)

| Feature | Check | Result |
|---|---|---|
| Excise IPC contract | `excise.js` registers all 9 channels preload/UI call (5 original + `getChatai`, `getFLR4`, `exportChataiPDF`, `exportFLR4PDF`) | ✅ |
| FL-3A sales source | `bill_items ⋈ bills`, `COALESCE(is_voided,0)=0`, grouped by `peg_size_ml` — replaces dead `bar_order` join | ✅ |
| sold/purchased filters | `reference_type='bill' AND is_reversal=0` / `reference_type='purchase'` | ✅ |
| Bulk liters | per-row `bulk_liters` + PDF column + section/grand totals | ✅ |
| Chatai / FLR-4 data | return shapes match `ExciseRegister.jsx` (`rows[].bulk_liters`, `columns[]/rows[].values`) | ✅ |
| `excise_address` | default seeded; `getExciseMeta` reads it; Settings field saves it | ✅ |
| Editable rate | `orders:updateItem` accepts `unit_price`; cart price tap-to-edit; persists via `orders:replaceItems` | ✅ |
| Migration 22 | `customers` table + `orders.customer_id`; `hasColumn`-guarded, additive | ✅ |
| schema.js parity | `SCHEMA` + migration 17 run clean on fresh sql.js DB (verified in-process) | ✅ |

## Manual verification recommended (cannot be automated here)

- Open Excise Register → FL-3 Chatai + FLR-4 tabs render (previously threw "no handler").
- FL-3A PDF shows Bulk Ltr column + address + "REPORT Of" date.
- POS: tap a cart line's price → edit → Generate Bill → line total uses edited rate.
- Settings → Excise & Licence → Excise Address saves and appears on FL-3A header.

## Known remaining gaps (documented in GAP_MATRIX.md)

- Tax profiles (CGST/SGST split) — deferred, needs UI design.
- TPDetails.xls import — file not in repo, CLIENT INPUT.
- Recipe/BOM deduction — CLIENT INPUT, hook point documented.
- Customer picker UI + khata→customers link — table ready, wiring deferred.
