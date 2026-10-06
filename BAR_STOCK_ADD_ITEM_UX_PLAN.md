# BarStock Add/Edit Modal — UX Redesign Plan

Status: **PLAN — approved audit done, not yet implemented.**
Scope: `src/screens/BarStock.jsx` Add/Edit Liquor Item modal only. No backend/schema changes.

## Problems (from user feedback + audit)

1. **Sale price is buried** — the bottle's selling price lives only inside the "Sell as" ladder's `750ml btl` row. No labelled field.
2. **Fields look duplicated** — "Purchase Cost" vs "Wholesale/MRP" read as the same thing; MRP silently auto-fills sale_price, so the same number appears twice.
3. **Sections vanish silently** — for shells, whole sections disappear; for sub-brands the pour ladder disappears. Operator can't tell the form changed because it "works that way" vs a bug.
4. **Noise** — locked "This is a liquor item" checkbox, multi-line explainer paragraphs, hint text everywhere.
5. **Order** — Pricing sits before "Sell as", but the ladder's price column *is* the pricing. Two mental models for the same thing.

## Backend audit (verified against `database/schema.js` `inventory_items`)

- Columns the modal writes: `name, display_name, category, bottle_size_ml, case_size, purchase_unit, conversion_qty, consumption_unit, current/store/counter_stock, min_stock_level, counter_par, counter_auto, cost_per_unit, mrp, excise_class, origin, scm_item_code, is_parent_brand, parent_item_id, pour_priority` + menu rows via `menu.addItem`.
- **Dead columns** (no reads anywhere — never render): `barcode`, `abv_percent`.
- **Stored-only** (legacy price fallback + margin report — keep writing, don't render): `commission_type`, `commission_value`, `unit` (hardcoded 'Bottles').
- `is_liquor` — always 1 on this screen; locked checkbox is pure noise → remove.

## Proposed layout — same 2-col `3xl` modal, 5 sections, nothing silently hidden

### 1. What are you selling (Identity)
- Brand Name (excise/SCM) *
- Short Name — POS button label (optional)
- Category (select / "+ new")
- **Brand toggle row** (always visible, one line):
  - `○ Regular item  ● Brand only — pegs pour from sub-brands` (radio, add mode)
  - Edit mode: same radio disabled + inline count "N sub-brands · +Add"
  - Sub-brand: sky banner "Sub-brand of {X} · [Unlink] · Pour order [__]" (stays)
- No "liquor item (locked)" checkbox — delete it.

### 2. Bottle
- Bottle Size pills + custom input
- Case size (bottles/case) — auto-filled, single input
- "Comes in packs?" inline row (purchase_unit + conversion) — keep, shorten hint to one line

### 3. Prices — one place, three labelled inputs
- **Counter Price / Bottle (₹) — what customers pay** ← `sale_price`. THIS is the sale-price field the user couldn't find. Standalone, prominent.
- **Purchase Cost / Bottle (₹) — what you pay** ← `cost_per_unit`
- **MRP / Wholesale Rate (₹) — permit-holder bills** ← `mrp`; hint: "fills counter price if left blank" (behavior stays, now it's *labelled*)
- Margin line stays but only when cost & price filled.

### 4. Stock
- Opening Stock (BottleStockInput), Min level, Counter Par + auto-replenish, stock_pool (edit only)
- **Shell mode: section stays visible, fields disabled**, greyed, with one info line "Brand holds no stock — add sub-brands for stock." Nothing hidden.
- Sub-brand: unchanged.

### 5. On the menu — Sell-as ladder
- Same ladder (pour chips + bottle row + +ml custom).
- **Bottle row price input REPLACED by read-only "uses Counter Price above"** — single source of truth, kills the "two price boxes" confusion.
- Shell: sealed row row renders disabled w/ note "sealed bottles sell on sub-brands" (visible, not removed).
- Sub-brand: ladder renders but pour rows disabled w/ note "pours are ticked on the brand — only sealed row here".
- "Scale other sizes like 60ml" stays.
- Hint strip collapsed to one line.

### 6. Excise & codes
- Excise Class, Origin, SCM Item Code
- Shell: SCM input visible-but-disabled + note "brand carries no SCM — each sub-brand has its own"
- Sell-order pool buttons (edit, !hideNonTp, non-shell) — move here under "Advanced" subheader? Keep at bottom, fine.

## Rules

- **Never silently remove a section** — disable + one-line reason instead. Operator always sees the full shape.
- One-line hints max; delete every 2+ line explainer.
- `emptyForm`/`openEdit`/`handleSave` payloads unchanged — pure presentation refactor.
- Keep `form.bottle_on` binding on the sealed row tick; price input removed from that row, `form.sale_price` now driven by section-3 input only.

## Implementation steps (when approved)

1. Add section-3 "Counter Price" input bound to `form.sale_price`; strip the input from the ladder's sealed row (keep tick + label).
2. Relabel Pricing inputs; add "auto-fills counter price" hint to MRP.
3. Replace `{!form.is_parent_brand && ...}` section removals with disabled-render + reason line (Stock, SCM, packs, sealed row).
4. Replace `{!form.parent_item_id && ...}` pour-ladder removal with disabled rows + note.
5. Delete locked liquor checkbox + redundant hints.
6. Update Modal title: "Add Liquor Item" → keep; subtitle line optional.
7. `node --check` + `vite build`.

## Open question for operator

- Should "Scale like 60ml" and the `+ml` custom-size row stay inside the ladder (current) or move to a footer row? Recommend: keep — zero benefit moving.
