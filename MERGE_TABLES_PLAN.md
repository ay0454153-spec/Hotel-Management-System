# Multi-Table Merge — Implementation Plan

Status: IMPLEMENTED (2026-09-30) — shipped as renderer-side N-way merge in
`TablesScreen.jsx` (no backend changes): multi-select picker + host dropdown,
`handleMergeTables()` does read-phase snapshot (getTableBills + getBillByOrder
per bill — fixes the getBilledOrder LIMIT-1 multi-bill leak; orders via
getTableOrders + getById), payments preflight aborts before any write, then
either order-level pour (transfer/addItems/cancel) or void-all + one combined
generateBill. Original atomic-service design below kept for reference.
Target env: LIVE (Prince Bar / Deepali). Safety-first, additive only.

## 1. Goal

Merge **any number of tables** (2, 3, 4, …) — occupied, bill-ready, or empty —
into **one host table with a single combined bill**, atomically.

## 2. Current state (audit refs)

- `TablesScreen.jsx:355` `handleMergeTable` — **pairwise only** (one source → one target). Two paths:
  - Order-level (no bills): `orders:addItems` / `orders:transfer` / `orders:cancel` + cart concat.
  - Bill-level: `billing:cancelBill` both sides → `orders:cancel` leftovers → one `billing:generateBill` on target.
- Merge picker (`TablesScreen.jsx:1079`) — single-select, content tables only.
- Context menu gates (`:965`, `:997`) — Shift/Merge hidden on truly empty tables (they have nothing to move; empty tables already appear as Shift *targets* at `:1050`).

## 3. Defects found (fix inside this work)

- **Multi-bill blind spot**: `billing:getBilledOrder` (`ipc/billing.js:1109`) is `LIMIT 1` — a table holding a 2nd-party bill loses its older bill during merge (left open, items dropped from the combined total). `billing:getTableBills` (`:1178`) already returns **all** non-voided billed orders + payment state — merge must use it.
- **Non-atomicity**: the pairwise renderer chain (cancel → cancel → generate) leaves voided-bills-no-rebill if any step fails mid-way. N-way makes this worse. Fix: one backend transaction.

## 4. Confirmed building blocks

- `BillingTransactionService._inTransaction` nests via `db._inTx` — inner `cancelBill`/`generateBill` calls join an outer tx; any throw rolls back everything. Atomic N-way merge is possible **without new savepoint machinery**.
- `cancelBill` per bill: reverses bill-linked OUT movements (restores counter stock), voids bill, cancels order, releases table; throws `BILL_HAS_PAYMENTS` when completed payments exist (incl. partial).
- `orders:getTableOrders` / `billing:getTableBills` — all active orders / all open bills per table.
- `generateBill` consumes stock for liquor items — net-zero when combined with the restorations.

## 5. Decisions (locked)

- **Dine-in tables only** — Takeaway/Delivery orders have `table_id NULL`; excluded from the picker.
- **Host table** — operator picks which table gets the combined bill (default: the right-clicked table). Sources become `available` after merge.
- **Empty tables in selection** — allowed; they contribute nothing and are already free (harmless no-op). At least ONE table with content required, else `NOTHING_TO_MERGE`.
- **Any completed/partial payment on any bill aborts the ENTIRE merge** — no partial merges, ever. (The only bill that can sit on a table with payments recorded is a partially-collected cash/UPI/card bill.)
- **Khata is not involved** — verified: a khata-settled bill transitions its order to `'paid'` (`completePayment`), so it never appears in `getTableBills` (`o.status='billed'` only). Merge sees only normal unpaid bills. No khata handling needed.
- **Reserved tables** — excluded from picker.
- **No print** on merged bill (matches pairwise); KOT reprints not triggered (food already served).

## 6. Implementation steps

### Step 1 — Backend: `TableMergeService` (`services/commercial/TableMergeService.js`)

Single method `mergeTables({ sourceTableIds, targetTableId, carts, userId, gstPercents })` inside one `_inTransaction`:

1. **Preflight (read-only)** — per participating table: active orders (`status IN ('open','held','billed')`), non-voided bills (the `getTableBills` query shape), payments check per bill.
   - Any bill with completed payments → throw `MERGE_BLOCKED` listing `{table, billNumber, paid}`.
   - Total captured items = 0 → throw `NOTHING_TO_MERGE`.
   - `dryRun: true` option returns the computed merge (items, totals, void-list) **without mutating** — powers the confirm dialog + a safe preview.
2. **Void phase** — `billingTx.cancelBill(billId)` for every open bill (nested tx joins outer).
3. **Close phase** — cancel remaining open/held orders (`UPDATE orders SET status='cancelled'`); free their tables.
4. **Compose** — append (no dedup) all captured lines: billed `order_items` + open `order_items` + renderer-supplied carts per table. Same item-shape + inventory linkage lookup as pairwise (`menu.getItems` enrich for `is_liquor`/`category_id`/`inventory_item_id`/`peg_size_ml`).
5. **Tax** — `TaxService.compute` fallback `foodGst`/`liquorGst` (mirror pairwise).
6. **Generate** — one `generateBill` on `targetTableId` (print=false, `payment_method='cash'` placeholder unpaid, `idempotency_key`).
7. **Tables** — all sources → `available`; target → `billing`.
8. Return `{ billId, billNumber, voidedBillIds, mergedTableIds }`.

### Step 2 — IPC + preload

- `billing:mergeTables` in `electron/ipc/billing.js` → `billing.mergeTables` in `preload.js`.

### Step 3 — UI (`TablesScreen.jsx`)

- Merge picker modal → multi-select: chips per floor, per-table badge (`BILL ₹X` / `ORDER` / `FREE`); explicit **"Combine into"** host selector (defaults to context-menu table).
- Confirm dialog lists: tables merging → host, count of bills being voided + their numbers, combined item count + est. total.
- On success: stay on Tables screen (refresh), toast `Merged T1+T2+T3 → T5 · Bill BILL-12`; optional navigate to host POS for immediate settlement — decide in review.
- Keep Shift as-is (move-to-empty already covered).

### Step 4 — Pairwise convergence

- Re-route existing `handleMergeTable` through `mergeTables([src], tgt)` — deletes duplicated logic AND gets the multi-bill fix for free. Context-menu gating stays unchanged.

## 7. Non-goals

- Bill splitting / partial merges / persisted "table group" seating links.

## 8. Safety (live env)

- `dryRun` preflight = preview before any write; confirm dialog shows exact void-list.
- First live use: take `backup:create` immediately before; verify on a copied DB first (`scripts/_verify-merge.js`).
- Retry-safe: on success all sources are empty → a retried call errors `NOTHING_TO_MERGE` instead of double-billing.

## 9. Test plan (mirror `_verify-expenses.js`)

- 2-table order-only merge; 3-table mixed (billed + open + cart + empty); N=4 stress.
- Multi-bill table (2nd party) merged → both bills voided, items captured.
- Paid / partially-paid bill in set → whole merge aborts, DB untouched.
- Stock exactly-once: `stock_movements` reversal pairs + one OUT set on merged bill.
- `dryRun:true` returns preview, zero mutations.
- `node --check` all touched files + `vite build` clean.
