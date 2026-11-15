# Service Board — History Tab UI/UX Audit + Improvement Plan

**Date:** 2026-11-14 · **Scope:** `src/screens/ServiceBoard.jsx` (History tab) end-to-end — IPC → merge → filter → table → modal → export.
**Status:** AUDIT ONLY — no code written.

---

## 1. What the screen does today (verified pipeline)

Data sources (all fetched in parallel in `loadHistory`, ServiceBoard.jsx:204):

| Source | Returns | Date field used |
|---|---|---|
| `billing:getKitchenHistory` | Bills w/ **food** items only (order_items, is_liquor≠1) | `COALESCE(paid_at, billed_at)` |
| `billing:getBarHistory` | Bills w/ **liquor** items only (is_liquor=1) | same |
| `kot:getHistory` | **All** KOT tickets in range, all statuses | `created_at` |
| `bar:getHistory` | **All** BOT tickets in range, all statuses | `created_at` |

Merge logic (ServiceBoard.jsx:213–256):

- Food + liquor bill halves merge by `bill.id` into one bill row (`_kind:'food'|'liquor'` per item).
- Every KOT/BOT becomes a **separate row** (`isTicket:true`, `bill_number`=ticket number, `paid_at=created_at`).
- Reverse link: bill picks up `linkedTickets[]`; ticket gets `linked_bill_number` (from SQL subquery on `bills.order_id`, `is_voided=0`).
- Final sort: `paid_at` DESC string compare → rows interleave by time, group by day.

Filters today (two chip rows):

- **Row 1:** quick ranges (Today/Yesterday/7D/Month) + date pickers + search box.
- **Row 2:** `All items|Food|Liquor` (item kind) · `all|cash|upi|card|khata` (payment) · `All bills|*Rate changed|Discounted` (flags).
- **There is NO record-type filter** (Bills vs KOT vs BOT). That is the user's ask.

Table columns: `Time | Bill # | Source | Customer | Items | Payment | Total | (actions)`.

---

## 2. Problems found (ranked)

### P1 — Duplicate-looking rows: a billed ticket shows as its own row AND under its bill

This is exactly what the screenshot shows: `BILL-0001` (VOID) and `BOT-0001` are the **same order** but render as two independent rows. The `linkedTickets` / `billed →` hints are 10px grey text — easy to miss. Result: user thinks entries are duplicated.

### P2 — Tickets keep stale operational status in History

Ticket status is operational only — billing never advances it (`bar.js:297`, `kot.js:294` only move new→preparing→ready→served manually). So `BOT-0001` shows a red **NEW** badge in History even though the order was billed and (in screenshot) the bill itself is VOID. The `Payment` column shows `NEW` — meaningless for a historical row. `linked_bill_number` also goes NULL when the bill is voided (subquery filters `is_voided=0`), so even the weak hint disappears exactly when you need it most (void→rebill audit trail).

### P3 — No record-type filter

User ask: top-level `All | Bills | KOT | BOT` selector. Today only item-kind (`Food/Liquor`) exists, which silently **remaps** tickets: KOT rows behave as "food", BOT rows as "liquor" — so `Food` shows food-bills + KOTs mixed. Not what an operator expects.

### P4 — Payment filter silently drops all tickets

Any `payFilter ≠ all` removes every ticket row (no `payment_method`). No explanation; count strip just shrinks. Should be explicit that payment applies to bills only.

### P5 — Column semantics shift per row type

`Payment` column = tender badge for bills but **status badge** for tickets; `Total` = ₹ for bills, `—` for tickets. Readable but inconsistent — a dedicated `Type` (BILL/KOT/BOT) column + `Status` column would read cleaner.

### P6 — Items column reads from `order_items`, not `bill_items`

History rows list original sent items; post-return state isn't reflected in the row (the bill modal handles returns correctly via `getBill`). Minor — row is a summary — but a `×N returned` hint would help.

### P7 — Small defects

- Summary strip renders `1bill · 1ticket` tight (missing space — cosmetic).
- `has_other` mixed-bill flag computed in IPC (`billing.js:916`) but **never rendered**.
- `waiter_name` / `bartender_name` fetched but never shown — waiter attribution invisible (useful for audits).
- Standalone tickets (`order_id` NULL — quick sends) can never link to a bill; they permanently read `NEW`/`— not billed yet`. Should be labeled `Quick send` explicitly.
- Empty state text says "No **paid bills** in this range" even when the view is tickets.
- `kot.js:372-373` duplicate `module.exports` line (cosmetic, pre-existing pattern).
- Export doc lacks a Type column; ticket rows export status under "Payment".

---

## 3. Plan — Option A: record-type filter + billed-ticket folding (recommended)

No backend/schema changes required — all client-side except two tiny IPC payload adds (optional).

### 3.1 Top filter row — add record-type chips FIRST

Reorganize chip row 2 into a logical left→right order:

```
[All | Bills | KOT | BOT]  |  [Items: All | Food | Liquor]  |  [Pay: All | Cash | UPI | Card | Khata]  |  [Flags: Rate changed | Discounted]
```

- `recordType` state: `'all' | 'bills' | 'kot' | 'bot'`, persisted in `sbHistoryFilters`.
- `kot`/`bot` → show only that ticket kind. `bills` → only bill rows. `all` → current merged view (with folding below).
- Item-kind + payment + flags keep working on top (document that payment/flags apply to bills; when `recordType` is kot/bot, grey out Pay+Flags chips with a tooltip instead of silently dropping rows).

### 3.2 Fold billed tickets under their bill (default "All" view)

A ticket whose `linked_bill_number` (or voided-link) resolves is **redundant** — its contents live inside the bill row already via `linkedTickets` chips.

- Default `All`: hide tickets that have a linked bill → kills the duplicate-row confusion. Unbilled/orphan tickets still show (they're the ones needing attention).
- `KOT`/`BOT` filters: show the full ticket register (all tickets incl. billed) — this is the audit view.
- Add a small "N billed tickets hidden" caption under the All view so it's discoverable, not magic.
- Needs one IPC fix to work in the void case: `linked_bill_number` subquery should return the **latest bill regardless of void state** (drop `is_voided=0`, add `ORDER BY id DESC LIMIT 1`) and let the row render `billed → BILL-0001 (void)`. Two-line change in `kot.js:268` + `bar.js:270`.

### 3.3 Derived display status for ticket rows

Replace raw operational status in History with a computed state:

- `linked_bill` → chip `BILLED →` (teal) linking text; modal shows the bill number + click-through to open the bill.
- `order_id NULL` → chip `QUICK` (slate).
- else → keep operational chip (NEW/PREPARING/READY) — these genuinely need chasing.

This removes the misleading red `NEW` on settled work.

### 3.4 Type + Status columns

- New narrow `Type` column: `BILL` / `KOT` / `BOT` badge (replaces the inline badge next to the number).
- `Payment` column → rename to `Payment / Status` OR keep `Payment` for bills and put derived ticket status there (current behavior, now correct via 3.3).
- `Total` for unbilled tickets: show `Est. ₹X` in muted text instead of bare `—` (items have unit_price; modal already computes it).

### 3.5 Sequence/grouping

- Keep `paid_at/created_at` DESC + day headers — chronology is already correct.
- Within a day, when a ticket and its bill share a timestamp-window order, the bill row shows its `linkedTickets` inline — folding (3.2) removes the rest of the noise.

### 3.6 Small wins (same pass)

- Show `waiter_name`/`bartender_name` in the Source cell sub-line (data already fetched, zero cost).
- Surface `has_other` as a `±bar`/`±food` mini-badge on bills when the item-kind filter hides half the bill — so a Food-filtered ₹600 bill isn't mistaken for a ₹600 food bill.
- Fix `1bill` spacing; empty-state text per recordType ("No tickets sent in this range").
- Export doc: add `Type` column; move ticket status out of the Payment column.
- Persist `recordType` in `sbHistoryFilters` like the rest.

### 3.7 What NOT to do

- **No schema changes** — no new columns; `linked_bill_number` already exists, just fix its void handling.
- **No auto-advance of ticket status on billing** — operational status is deliberately decoupled (KOT/BOT ≠ billing). Display layer derives the billed state instead.
- **Don't merge ticket items into bill items** — they're different sources of truth (order_items vs kot_items/bar_order_items); keep them as linked entities.

---

## 4. Alternative considered — Option B: sub-tabs inside History

`History → [Bills] [KOT] [BOT]` as three sub-views. Rejected: loses the unified chronological timeline the user explicitly likes ("BOT KOT and bill simultaneously on one screen"), and doubles the filter state surface. Option A's `All` view keeps the timeline while the type chips give the split when wanted.

---

## 5. Effort estimate (when approved)

| Change | Where | Size |
|---|---|---|
| recordType chips + filter logic + persistence | ServiceBoard.jsx | ~40 lines |
| Billed-ticket folding + "N hidden" caption | ServiceBoard.jsx | ~25 lines |
| `linked_bill_number` void-aware | kot.js:268, bar.js:270 | 2 lines each |
| Derived ticket status chip | ServiceBoard.jsx | ~20 lines |
| Type column + Est. total + waiter/bartender + has_other badge | ServiceBoard.jsx | ~30 lines |
| Export doc Type column + text fixes | ServiceBoard.jsx | ~15 lines |

Renderer-only except the 4 backend lines — **no schema, no preload changes** (all IPC already returns needed fields).
