# TP SCM-Gated Import — Audit + Implementation Plan

Status: **PLAN ONLY — no code yet** (2026-12-01)
Scope: TP import pipeline, purchase_lines storage, Purchase History display, new-brand confirmation gate.

---

## 1. Why this exists

Hotel Deepali's live DB accumulated duplicates because TP lines that failed to match were silently auto-created:

- **TP FL1175-191126/6811** created inventory 674 (Old Monk Very Old Vatted XXX Rum, SCM `SCMPL0041326`) as a bare `create_new` insert — no operator detail entry at commit time.
- Menu duplication: peg rows were later generated in BarStock under the **full inventory name** (`"Royal Green Supreme Blended Whisky 60ml"`) while an older hand-imported set used **short names** (`"Royal Green 60ml"`) — `menu.js` `dupKindExists` guards name only, and `BarStock` checks only its in-memory `menuRows`.
- 4 new items were minted the same night via the TP `create_new` path (674/675/676/679), every one of them bypassing detail entry.

**User rule (this plan):** SCM code is the *only* authoritative link between a TP line and a brand. A TP line whose SCM code is unknown must not create an inventory item until the operator confirms it is a genuinely new brand and fills the details: SCM code, bottle size, POS name, peg sizes/prices, category.

---

## 2. Current pipeline — audited facts

### Parse — `electron/utils/tpParser.js`
TPDetails .xls (HTML) → per line: `scm_item_code`, `item_name`, `size` (`"180 ML (24)"` → `bottle_size_ml` + `case_size`), `qty_cases`, `qty_bottles`, `quantity`, `batch_no`, `mfg_month`, `mrp`, `bulk_liters`, `abv_percent`. **All fields needed are already parsed.**

### Preview — `electron/utils/tpPreview.js`
- `matchItem` (l.22–41): exact `scm_item_code` match → else exact normalized **name** match (`norm`, no size token handling, no punctuation tolerance).
- `classifyLine` (l.57–79): `missing_data` > `ambiguous` (name matched >1 item) > `size_mismatch` (matched but TP size ≠ item size) > `matched` > `new`.
- `capture_scm` flag backfills SCM onto a matched item lacking one; `flag_liquor` marks matched items liquor.

### UI resolution — `src/screens/Purchases.jsx`
- `tpLineResolution` (l.119–125): `matched`→match, **`new`→create (auto)**, pending statuses→unresolved.
- Per-line actions: Match/Rematch (picker), Use match, Create new, Skip.
- Preview table shows SCM code under the name (l.1336–1340) with a `+SAVE` badge when `capture_scm`.
- **Hole:** a `new` line needs zero interaction — it resolves to `create` by itself and commit proceeds.

### Commit — `electron/utils/tpCommit.js`
- `create_new` → `INSERT INTO inventory_items (name, category='Liquor', unit='bottles', is_liquor=1, bottle_size_ml, case_size, mrp, abv_percent, scm_item_code)` — hardcoded Liquor category, no excise_class, no menu rows, no detail gate.
- Matched path: backfills `scm_item_code` (never overwrites) + `scm_code_map` upsert (code → brand/size_label/size_ml).
- `purchase_items` insert stores: `item_name` (TP verbatim), qty, rate, `tp_no`, `qty_cases`, `case_size`, `batch_no`, `mfg_month`, `mrp`.
- **Does NOT store `scm_item_code`, `size_label`, or `bottle_size_ml` on the line** — TP-verbatim SCM/size are unrecoverable after commit.

### Storage — `database/schema.js:357`
`purchase_items` columns: `tp_no, qty_cases, case_size, batch_no, mfg_month, mrp` — **no `scm_item_code`, no `size_label`, no `size_ml`**.

### History — `src/screens/PurchaseHistory.jsx`
View modal columns: `# | item_name | qty | rate | TP no | total`. **No SCM code, no size** anywhere in list or detail.

---

## 3. Requirements (decoded)

- **R1 — SCM-first linking:** TP lines link to inventory by SCM code only. A name match is a *suggestion* the operator must explicitly accept — never an auto-link and never an auto-create.
- **R2 — New-brand gate:** no inventory item is created until the operator confirms "this is genuinely new" and fills: SCM code, bottle size ml, POS/menu name, peg sizes + prices, category.
- **R3 — New SCM indicator:** preview rows with an unseen SCM code get a distinct UI badge; clicking opens the detail editor prefilled from the TP line.
- **R4 — TP verbatim in history:** purchase lines store and display the SCM code + bottle size as they came on the TP (independent of any later item edits).
- **R5 — No silent duplicates:** name-similar items are shown as candidates for manual linking, but the default for unseen SCM is "new — needs details", not "create".

---

## 4. Design

### D1 — Matcher changes (`tpPreview.js`)

```
if (scm_item_code) → exact SCM match → 'matched' (by:'scm_item_code')
else / no hit:
  candidates = items where norm(name) matches →
    0 candidates → 'new_brand'   (was 'new')
    1 candidate  → 'name_suggest' — shown with suggestion, default UNRESOLVED
    >1           → 'ambiguous'   (unchanged)
size_mismatch on SCM match → keep, block commit until operator accepts
```

- Rename `status:'new'` → `new_brand` so the resolver can't auto-create.
- `name_suggest` behaves like `ambiguous`: unresolved until operator picks "Link to <item>" or "Create new".
- Keep `capture_scm`/`flag_liquor` for the matched path.
- Shell exclusion (`is_parent_brand`) stays.

**Backend enforcement:** `commitTpPurchases` treats `create_new` as valid **only** when the line carries the operator-filled `new_item` detail object — see D3. A bare `create_new` flag (no details) throws, matching the existing qty guard's "backend is authoritative" style.

### D2 — New-brand detail gate (UI + payload)

Preview row for `new_brand`:
- Badge: **`NEW SCM`** (indigo) on the SCM code + `NEW BRAND` status pill.
- Button **"Set up item…"** → `NewBrandSetupModal` (new component, reuses `BrandComposer` patterns):
  - Read-only TP facts: SCM code, TP item name, bottle size ml, case size, qty, MRP, batch/mfg.
  - Editable: **POS display name** (prefilled = TP name cleaned of size token), **category** (default category of same-named brands or 'Liquor'), **excise_class** (IMFL/MML/Wine/Beer/Breezer guess from name keywords, editable), **bottle_size_ml** (prefilled), **case_size**, **MRP**, **cost/rate**.
  - **Peg ladder:** 30/60/90/180 toggles + price per size (suggested via `menu:calculatePrice`, editable).
  - **Sell sealed bottle:** toggle + price.
- Saved into `l._new_item = { display_name, category, excise_class, bottle_size_ml, case_size, mrp, rate, pegs:[{ml,price}], sell_sealed, sealed_price, menu_name }`.
- `tpLineResolution`: `new_brand` + `l._new_item` → `create`; `new_brand` without details → **unresolved** → commit button stays disabled (existing `tpUnresolved` gate).
- Operator may still link manually (Match picker) or Skip — same as today.

### D3 — Commit writes (`tpCommit.js`)

- `create_new` requires `l.new_item`; throws `TP …: new item needs operator details` if absent.
- INSERT uses the operator fields: `display_name`/`menu_name` → `name`, `category`, `bottle_size_ml`, `case_size`, `mrp`, `abv_percent` (TP), `scm_item_code`, `excise_class`.
- Same transaction also creates menu rows:
  - sealed row `{name: display_name, price: sealed_price, inventory_item_id}` when `sell_sealed`;
  - one peg row per enabled `{ml,price}` → `{name: "${display_name} ${ml}ml", peg_size_ml: ml}`.
  - Before each peg insert, reuse-check `SELECT id FROM menu_items WHERE inventory_item_id=? AND peg_size_ml=?` → update price instead of insert (prevents Royal Green-style dup even on re-runs).
- Fallback when caller omits `new_item.category`: keep `'Liquor'`.

### D4 — TP verbatim on purchase lines (schema + writers)

Migration `v<N>` (hasColumn-guarded, all client DBs):
```sql
ALTER TABLE purchase_items ADD COLUMN scm_item_code TEXT DEFAULT NULL;
ALTER TABLE purchase_items ADD COLUMN size_label    TEXT DEFAULT NULL;
ALTER TABLE purchase_items ADD COLUMN size_ml       INTEGER DEFAULT NULL;
```
- `tpCommit` fills from the line: `scm_item_code`, `size_label = l.size` (e.g. `"180 ML (24)"`), `size_ml = l.bottle_size_ml`.
- `purchases.js` manual-entry insert: fill `scm_item_code`/`size_ml` from the picked inventory item (verbatim label blank — not a TP line); updateDraft re-insert path same.

### D5 — History & entry grid display

- `PurchaseHistory.jsx` view modal: add **SCM** + **Size** columns; read `purchase_items.scm_item_code`/`size_ml`/`size_label`, fall back to joined `inventory_items.scm_item_code`/`bottle_size_ml` for pre-migration rows.
- `Purchases.jsx` entry grid already shows `scm_item_code` + `size_label` from the item join — add the line-level verbatim when present (TP-came data wins for TP-sourced lines).
- `purchases:getById` SELECT already joins inventory — add `pi.scm_item_code AS pi_scm_item_code, pi.size_ml, pi.size_label` to the projection.

### D6 — Uniqueness backstops (same migration)

```sql
CREATE UNIQUE INDEX IF NOT EXISTS uq_inv_scm_code
  ON inventory_items(scm_item_code) WHERE scm_item_code IS NOT NULL AND scm_item_code != '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_menu_inv_peg
  ON menu_items(inventory_item_id, peg_size_ml) WHERE peg_size_ml IS NOT NULL;
```
- Need a **dedupe pass first** on live DBs: for each (inv,peg) group keep lowest id, delete/migrate sales rows referencing extras (`bill_items.menu_item_id`, `order_items.menu_item_id`) or set `is_available=0` + note — decide per-brand with client (Royal Green 30/60/90 old vs new prices differ ₹50→60, ₹73→110).
- SCM index is safe: audited 0 duplicate `scm_item_code` rows; blanks are NULL → excluded.

### D7 — scm_code_map stays portal-facing

`scm_code_map` keeps feeding SCM file exports; new-brand gate also upserts it on commit so the portal label + size stay current. (No change to its contract.)

---

## 5. Edge cases

- **SCM-less TP line (rare):** no code → `name_suggest`/`ambiguous` path only; can still create new via full setup modal (SCM field empty — item gets no code, dedupe relies on name+size from then on).
- **TP line SCM collides with a different item's code:** impossible post-D6; pre-migration collision surfaces as `matched` (already correct).
- **Two lines same TP, same SCM:** both match same item → stock sums correctly (existing behaviour).
- **Size mismatch on SCM match:** unchanged — operator must "Use match anyway" or "Create new".
- **Operator abandons setup mid-import:** line stays unresolved → commit disabled → drafts only commit what was gated.
- **Pre-existing dups (Royal Green/Mumbai Malt):** D6 dedupe pass resolves before index creation; menu price review still needed (₹110 vs ₹73 on RG 60ml).

---

## 6. File-by-file checklist (for implementation)

| File | Change |
|---|---|
| `electron/utils/tpPreview.js` | `matchItem` drops auto-name-link → `name_suggest`; `classifyLine` emits `new_brand`; summary counts |
| `electron/utils/tpCommit.js` | `new_item` gate; detail-driven insert; menu row creation + peg reuse-check; line SCM/size verbatim |
| `electron/ipc/import.js` | pass `new_item` through commitTP payload |
| `database/db.js` | migration v<N>: purchase_items cols + 2 unique indexes |
| `electron/ipc/purchases.js` | manual-line SCM/size fill; `getById` projection adds pi.* verbatim cols |
| `src/screens/Purchases.jsx` | `tpLineResolution` gate on `_new_item`; NEW SCM badge; `Set up item…` button |
| `src/components/purchases/NewBrandSetupModal.jsx` | **new** — prefilled detail editor (POS name, cat, excise, size, pegs, prices) |
| `src/screens/PurchaseHistory.jsx` | SCM + Size columns (verbatim → item fallback) |
| `translations.js` | `purchases.h_scm`, `h_size`, `newScm`, `setupItem`, `newBrand` strings en/mr |
| `tests/` | tpPreview name_suggest/new_brand cases; tpCommit new_item required; purchase_items verbatim persist; unique index enforcement |

---

## 7. Test plan

1. TP with unknown SCM → preview shows NEW BRAND + NEW SCM badge, commit disabled until setup filled; commit creates item + menu rows (sealed+pegs) in one tx.
2. Same TP re-imported → duplicate purchase dedupe still fires; no new items.
3. TP line name-matches existing item but SCM differs → `name_suggest` unresolved; link manually only.
4. History: pre-migration TP shows item's SCM/size; post-migration TP shows verbatim line values even after item rename.
5. Royal Green re-peg run → update path, no new menu row.

---

## 8. Open decisions for client

- Default peg sizes offered (30/60/90/180 vs client-favoured 30/60/90).
- Menu name for pegs: `<POS name> <ml>ml` (matches BarStock convention) — confirm.
- Who may run the setup modal (staff vs manager) — suggest STAFF with draft visible to all.
- Whether `name_suggest` shows before/after qty hint like matched lines do.
