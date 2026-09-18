# GAP MATRIX — Client Upgrade

Prioritized by evidence. Categories: READY / SMALL GAP / MEDIUM GAP / LARGE GAP / CLIENT INPUT.

| # | Feature | Gap | Evidence | Action |
|---|---|---|---|---|
| 1 | Excise FL-3A sales | **DEFECTIVE — fix now** | `excise.js` reverted: `bar_order` join yields 0 sales; preload/UI call 4 unregistered handlers | Rebuild `excise.js` STEP 9: `bill_items ⋈ bills(is_voided=0)` sales, bulk liters, address header, Chatai, FLR-4, 4 handlers |
| 2 | Excise movement filters | SMALL GAP | `sold_today` counts all 'out' incl. adjustments/reversals; `purchased_today` counts reversal 'in' | `reference_type='bill' AND is_reversal=0` for sales; `reference_type='purchase'` for receipts |
| 3 | `excise_address` setting | SMALL GAP | Not in settings defaults; FL-3A header needs address | Add default + `getExciseMeta` + Settings field |
| 4 | Editable line rate | SMALL GAP | `orders:updateItem` ignores `unit_price`; no UI path | Accept `unit_price` in handler; long-press/edit affordance in cart |
| 5 | Customers table | MEDIUM GAP | No `customers` entity; khata keyed by free-text name | Migration 22: `customers` (name, phone, address, permit_holder, permit_number); link khata + orders |
| 6 | Permit holder fields | MEDIUM GAP + CLIENT INPUT (semantics) | Nothing exists | Add columns now (nullable, no logic); FLR-4 permit row stays 0 until client defines rule |
| 7 | Tax profiles | MEDIUM GAP | Flat `food_gst_percent`/`liquor_gst_percent` only | `tax_profiles` + `tax_profile_components` tables; map category→profile; keep flat settings as fallback |
| 8 | TPDetails.xls import | CLIENT INPUT | File not in repo — format unknown | Request file; manual TP entry (STEP 10) already covers workflow |
| 9 | Recipe/BOM deduction | CLIENT INPUT | No recipe data or consumption rule supplied | Defer; hook point documented (`StockConsumptionService`) |
| 10 | POS tables, KOT/Bar, UPI QR, eBill, Reports, Khata, ServiceBoard | READY | See CURRENT_STATE_EVIDENCE.md | No action |

## Implementation order (this session)

1. `excise.js` rebuild (defect — breaks live UI calls)
2. `excise_address` setting + Settings field
3. Editable `unit_price` in `orders:updateItem`
4. `customers` table + permit columns (migration 22, additive only)
5. Tax profiles — deferred to next session (needs category-mapping UI design; flat rates keep working)
