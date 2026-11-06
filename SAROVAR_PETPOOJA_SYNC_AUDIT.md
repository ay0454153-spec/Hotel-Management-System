# Sarovar — Petpooja Sync Audit + APPLIED sync

**Date:** 2026-11-06 · **Client:** SAROVAR BAR AND RESTAURANT (Chandrapur) · **DB audited:** `%APPDATA%\samindra\clients\sarovar\samindra.db` (schema v98, copy — app untouched)
**Sources:** `Item_AreawisePrice_99722 (1).csv` (item master + area prices + EANs) and `Recipe_Report_2026_11_06_04_39_15.xls` (HTML-format Petpooja recipe/pour map)
**Audit scripts:** `_audit_petpooja_sarovar.js`, `_audit_pp_nonpeg.js`, `_audit_pp_flags.js` → `_audit_petpooja_sarovar.json`

## Headline: the DB already matches Petpooja ~99.9% — including the "pour from top bottle" rule

---

## 1. Pour links — "30/60/90 must deduct from the top bottle" ✅ ALREADY CORRECT

Petpooja's recipe model: each pour item maps to ONE raw material named after the bottle it deducts from — and that RM is always the brand's **top (largest) bottle** (e.g. `Glenwalk 1l ((30ML))` → RM `Glenwalk 1l`; 2000ml brands map to their 2L RM).

Our audit cross-checked all **930 recipe rows** → menu item → linked SKU:

| Check | Result |
|---|---|
| Recipe rows with matching menu item | **930/930** |
| Peg items (30/60/90/180ml) linked to the exact RM-named SKU | **596/596, 0 mismatches** |
| Non-peg rows (sealed bottles, piece items) linked to exact RM-named SKU | **334/334** |
| Recipe qty vs our `peg_size_ml` | **0 mismatches** |
| Linked SKU = family's largest bottle (`linksNotTop`) | **0 violations** |

Peg → bottle-size distribution (the size each peg family actually deducts from):

- **750ml** — 402 items (top size for most brands)
- **2000ml** — 48 items (2L brands — Petpooja's RM, correct)
- **1000ml** — 48 items (Glenwalk 1l etc.)
- **180ml** — 69 items — only where **180ml IS the brand's top bottle** per Petpooja (RM name is the 180 SKU)
- 700ml — 16, 200ml — 9, 375ml — 4

**Conclusion:** the "wrong" 180ml-pour convention is NOT in the Sarovar DB. The chandrapur-build importer was already recipe-faithful — it linked each pour to Petpooja's named RM. The 180ml convention lives only in the **Deepali** client's data model; Sarovar correctly uses top-bottle. **No relink needed.** If the client still reports pegs draining a wrong bottle, the check to run is a *per-brand* spot check in Bar Stock (e.g. scan one Royal Stag family), not a bulk relink.

## 2. Barcode scanner ✅ ALREADY WIRED

- New CSV's `SapCode` column is **100% empty** — EANs moved to `ItemShortCode` (911 × EAN-13).
- **911/911** of those EANs already exist on `menu_items.barcode`; 0 unmatched.
- `menu:findByBarcode` searches `menu_items.barcode` + `short_code`; `barcode_scanner_enabled=true` in settings.
- Family-scan UX already built: one bottle EAN is shared by all pour variants → scan opens the size picker (`PosScreen` famItems branch).
- 3 menu barcodes exist that aren't in this CSV — harmless leftovers.

## 3. Item & price coverage

| Check | Result |
|---|---|
| CSV items present as menu items | **1149/1150** (missing: a junk row literally named `.` — tell client to delete it in Petpooja) |
| Menu items absent from CSV | **0** |
| Base-price diffs | **1** — `Tuborg Classic 650`: CSV ₹310 vs DB ₹340 (likely an in-app edit after import — confirm which is right) |
| Area-tier price diffs (5 stored tiers) | **0** |

## 4. Real gaps (the actual to-do list)

- **[G1] 3 new selling areas not stored.** CSV now has 8 areas; we persist 5 (`ac`, `restaurant`, `counter`, `hut`, `parcel`). New: **Home Delivery, Lobby, AC1**. Client must say whether these matter (Lobby/AC1 = new seating areas? HD = delivery app price?). If yes → new tier keys + area-picker UX.
- **[G2] `inventory_items.barcode` all empty.** POS scanning works (menu-side), but scanning a bottle during **Purchase/Receive** or Bar-Stock lookup won't hit. Optional backfill: write the family EAN onto the top-bottle SKU too (or a `sku_barcodes` map if one SKU ever needs multiple EANs).
- **[G3] `menu_items.external_id` empty.** Re-syncs are name-matched — fragile against client renames in Petpooja. Backfill `external_id` = CSV `ItemID` (and decode the recipe report's hex `ItemID` — it's ASCII `id#recipeId`) so future imports are idempotent on ID, not name.
- **[G4] `menu_items.is_liquor` = 0 on all 1149 rows.** Dead flag — `menu:getItems` already supplies `ii.is_liquor` from the inventory join, so POS/Excise are unaffected. Fix for hygiene only.
- **[G5] `recipes`/`recipe_ingredients` tables empty — correct, not a bug.** Petpooja's "recipes" here are pour maps (single ML RM per item), covered by `inventory_item_id`+`peg_size_ml` links. Piece/Pkts items (5) are directly linked too. Nothing to seed. If client later wants true kitchen recipes (multi-ingredient), that export has no such data anyway (0 multi-RM rows, 0 addons).

## 5. Recommended plan (smooth, bar+restaurant ops)

1. **Confirm-with-client (5 min):** Tuborg 650 price; the `.` item; do they use Lobby/AC1/Home Delivery areas; spot-scan 2–3 bottles at the counter to confirm scanner hits.
2. **Idempotent sync script** (when client sends updated exports — repeat safely): parse both files, match on `external_id` (fallback normalized name), report diffs, apply: new items → create + link + tiers; price changes → update `menu_item_prices` + base price (or flag as client-edited); barcode changes → update menu_items; recipe changes → relink `inventory_item_id`/`peg_size_ml`. Dry-run default, `--apply` with backup. Never create SKUs for pours — only link to existing top-bottle SKUs; new brands' bottles come through Purchases/stock anyway.
3. **Backfills (one-time, small):** `external_id` from CSV ItemID; optionally `inventory_items.barcode` = family EAN on the top SKU; `menu_items.is_liquor` recompute from link.
4. **Area tiers (only if client confirms G1):** add `lobby`, `ac1`, `home_delivery` tiers from CSV; extend the area/price-tier picker. Until then the 5 stored tiers already cover what POS uses.
5. **Ongoing convention:** Petpooja Recipe Report is the *source of truth for pour links* (top-bottle); Item_AreawisePrice is truth for items/prices/EANs. Sarovar = top-bottle pour; Deepali = 180ml pour — keep this per-client rule documented so a future import doesn't flatten one convention into the other.

## Verified facts behind findings

- `menu:findByBarcode` (electron/ipc/menu.js ~L541): `WHERE mi.barcode=? OR mi.short_code=?` → menu-side EANs suffice.
- Family-scan picker: `PosScreen.jsx` — shared-EAN variants open `groupByBrand` size picker.
- Pour deduction: `peg_size_ml` × qty ÷ `bottle_size_ml` off the linked SKU's counter stock (StockConsumptionService); sealed items deduct 1 unit.
- `menu:getItems` returns `ii.is_liquor` from the inventory join → dead `menu_items.is_liquor` column is safe.
- Recipe report `ItemID` hex decodes to ASCII `itemId#recipeId`; join key to CSV is **name**, not ID (names matched 100%).

---

## APPLIED 2026-11-06 (~17:35 IST) — `_sync_petpooja_sarovar.js --apply`

Backup: `clients\sarovar\samindra-pre-petpooja-sync-2026-11-06T12-02-01.db`. App relaunched, post-validation backup clean.

| Op | Result |
|---|---|
| `menu_items.external_id` ← Petpooja ItemID | **1147/1149** filled (2 rows' CSV names collide — check `menu_items_not_in_csv`/dup names) |
| `inventory_items.barcode` ← family EAN on linked SKU | **324** SKUs stamped (scan-on-receive now hits) |
| `menu_items.is_liquor` ← linked SKU flag | **916** fixed (all 596 peg + 320 sealed now is_liquor=1) |
| New tiers `lobby`/`ac1`/`home_delivery` | **3438** rows into `menu_item_prices` (1146 items × 3) |
| `area_price_map` | **Lobby → `lobby`** wired (Lobby-floor tables now charge Lobby prices) |
| Menu barcode fills | 0 needed (911 already present) |

**Flagged, NOT auto-applied** (`_sync_petpooja_sarovar_report.json`):
- `Tuborg Classic 650` price: CSV ₹310 vs DB ₹340 — DB kept (in-app edit wins).
- 2 menu barcode conflicts (Mw Water 1l, Cd Soda 250) + 3 SKU conflicts — DB values kept; Petpooja EANs look stale.
- `.` item missing — delete it in Petpooja.

**Re-usable:** rerun `node _sync_petpooja_sarovar.js` (dry-run) / `--apply` whenever the client sends fresh exports — idempotent, external_id-keyed. Recipe/pour links need no sync step (verified 930/930).
