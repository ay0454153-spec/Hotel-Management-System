# CHANDRAPUR CLIENT PLAN — Sarovar Bar And Restaurant

Client identified from xlsx header: **"Sarovar Bar And Restaurant", At Post Vhyad(Buj) Sawli, Chandrapur, Maharashtra.**

Branch: `chandrapur` (created off `client-upgrade` @ df15414). Same per-client pattern as `prince-bar` / `hotel-deepali`.

## Audit results (2026-10-23)

### Source files (Downloads, both 2026-10-23 17:22)
| File | Contents |
|---|---|
| `Item_AreawisePrice_99722.csv` | 1150 items. Cats: **Bar Manu 915, Food 217, Beverages Menu 18**. Cols: ItemID, CategoryName, ItemName, SapCode (EAN barcode), ItemShortCode, ItemBasePrice, ContainerCharge, Dietary (veg 1041 / non-veg 92 / egg 17), then price+Available per area: **AC, Restaurant, Counter, HUT, Parcel**. |
| `item_recipee_converted-1.xlsx` | "Recipe Report" — 930 items, each mapped to **one raw material + qty + unit**. 753 items carry `((Nml))` suffix; bare names (`All Seasons 90`, `Old Cask 180`) are bottle/pint SKUs. 331 unique RMs; units ML×326, Pkts/Piece/PCS ×5. This is a **pour-map**, not kitchen recipes. |

### Live client DBs (%APPDATA%\samindra)
- `client.json` = `{"active":"hotel-deepali"}` — **this box currently runs Deepali, not Prince.**
- `clients\hotel-deepali\samindra.db` — HOTEL DEEPALI, Jalna, **schema v59**, 767 menu / 573 inv / 96 recipes / 44 tables / 87 bills.
- `clients\prince\samindra.db` — PRINCE BAR, **schema v58**, 232 menu / 106 inv / 206 price rows (tiers mrp,plus10,plus5) / 15 tables / 43 buyers / 17 bills.
- `resources/seed/samindra.db` on chandrapur branch = **still Deepali's catalog** (776 menu, 96 recipes, v26) — must be replaced before shipping.

### Gotchas already known
- **Migration-stamp bug**: any new migration must be versioned **>59** (max live stamp) or it's silently skipped on deepali DBs.
- Seed file is branch-owned, never merged across branches.
- `menu_items` has **no veg/dietary column** and no `is_available`→`available` mismatch (col is `is_available`).
- `menu_item_prices` (v42) = `menu_item_id + tier + price`, `UNIQUE(menu_item_id, tier)` — the natural home for the 5 area prices.

## Build plan (steps)

1. **Scratch DB** — create `%APPDATA%\samindra\clients\chandrapur\samindra.db` from a clean schema run (or copy seed → wipe catalog tables). Fresh init avoids Deepali-data leakage.
2. **Menu import** (CSV → menu_items + categories):
   - Map cats: `Bar Manu`→bar categories (sub-split by brand type: Whisky/Rum/Vodka/Beer/…), `Food`→food cats, `Beverages Menu`→beverages.
   - `menu_items.name` = ItemName, `barcode` = SapCode, `price` = chosen base tier (TBD).
   - 5 area prices → `menu_item_prices` rows (tier names TBD — see Q1).
3. **Inventory + pour map** (xlsx → inventory_items + link):
   - 331 RMs → `inventory_items` (is_liquor=1 for bar RMs, bottle_size_ml parsed from name).
   - Menu items `((Nml))` → `peg_size_ml` + `inventory_item_id` link to the RM's bottle SKU. Bare bottle items link to themselves (sealed sale).
   - Excise attrs (`excise_class`, `origin`) inferred from brand-name dictionary — same approach as Deepali import; **needs client review** for ambiguous brands.
4. **Food items** — 217 items, menu-only, `recipe_exempt=1` (no stock tracking; recipe file covers bar only).
5. **Identity settings** — `restaurant_name='SAROVAR BAR AND RESTAURANT'`, `excise_district='Chandrapur'`, licence no. + UPI from client (Q2/Q3).
6. **Tables/floors** — client layout TBD; default 10 tables until then. Areas (AC/Restaurant/Counter/HUT/Parcel) may map to floors/sections — decide with Q1.
7. **Seed replacement** — once verified live, copy chandrapur DB → `resources/seed/samindra.db` on this branch.
8. **Activation** — new box = new machineId → new licence key needed (HMAC machine-bound).

## Branch→DB loading rule (user's ask: "customization lives on different branches, app should load that db")

Current mechanism already switches DBs via `client.json`. Options:

- **Option A (zero code)** — keep client.json manual switch; document that on the Chandrapur install `client.json.active='chandrapur'`. Simple, but a dev box running another branch could accidentally open the wrong DB.
- **Option B (small code)** — bundled per-branch marker file (e.g. `resources/client.json {"defaultClient":"chandrapur"}`); `getDbPath()` uses it when `client.json` absent, and/or warns on mismatch. ~20 lines in db.js.

Recommend **B** — prevents the silent wrong-DB incident pattern we've already hit once.

## Open questions for user

- **Q1 — Price areas**: 5 price columns (AC/Restaurant/Counter/HUT/Parcel) + ItemBasePrice. Which is the default counter price? Do areas = POS sections/floors (pick price by table location), or a manual tier switcher at billing like Prince's mrp/plus10/plus5?
- **Q2 — Excise**: FL licence number, excise_district confirmation (Chandrapur?), and confirm 915 bar items should all be excise-classified (any IMFL vs beer/wine splits to verify).
- **Q3 — Identity**: restaurant_name spelling/casing for receipts, owner UPI ID(s), phone/address line for bill footer.
- **Q4 — Tables**: floor/section layout for Sarovar (counts per area). Also whether "HUT" etc. are physical sections.
- **Q5 — Other data**: any wholesale buyers / suppliers / khata customers to import? None in the files provided.
- **Q6 — Food recipes**: none provided — OK to run food with no stock deduction?

## File/artifact notes
- Importer precedent: `scripts/prince-seed-build.js` (xlsx→DB) + `scripts/import-recipes-xlsx.js` (Deepali recipe format) — Chandrapur xlsx is a different, simpler 4-col-group layout; needs its own parser or a flag.
- Audit script: `scripts/_audit_chandrapur.js` (temp, safe to delete).
