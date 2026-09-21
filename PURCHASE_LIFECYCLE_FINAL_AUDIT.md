# Purchase Lifecycle Controls — Final Audit

**Date:** 2026-09-19 · **Type:** Implementation + verification audit · **Verdict: YELLOW**

---

# Executive Summary

Draft-delete and confirmed-cancel lifecycle controls are now exposed through the Purchases UI on top of the **existing, unchanged backend**. `purchases:delete` → `PurchaseService.deletePurchase` (draft-only, zero stock touch) and `purchases:updateStatus('cancelled')` → `cancelConfirmedPurchase` → `ReversalService` (atomic full reversal) were already correct — this change wires them to row actions, view-modal actions, context-rich confirmation dialogs, loading states, and refresh. 12 new regression tests cover every spec case A–K plus paid semantics. All TP P1/P2 protections remain green.

Not GREEN solely because the 12-step manual QA checklist has not been executed in a running GUI (no automation available in this environment).

# Scope

Implemented: draft delete UI, confirmed cancel UI, confirmation dialogs with full context, loading/error/success states, list + detail refresh, regression tests, this audit. Not touched: backend services, stock architecture, schema, TP reconciliation, billing, KOT, recipes, excise, tax, pricing, paid-cancellation semantics.

# Existing Backend Verification

| Path | Behavior (verified in source) |
|---|---|
| `purchases:delete` → `deletePurchase` | `_inTransaction`; rejects non-draft with `CANNOT_DELETE_NON_DRAFT`; deletes `purchase_items` then `purchases`; **no stock reads or writes, no movements** |
| `purchases:updateStatus('cancelled')` → `cancelConfirmedPurchase` | `_inTransaction`; `alreadyCancelled` on cancelled; `invalidStateTransition` on draft/paid; pre-validates **all** IN movements (already-reversed check + `store_stock >= qty`) before mutating; `reverseMovement` per movement; status → `cancelled` |
| `updateStatus('paid')` | confirmed → paid only; no stock effect |
| Paid purchase cancel/delete | `cancelConfirmedPurchase` requires `confirmed` → paid rejected; `deletePurchase` requires `draft` → paid rejected. **Paid = terminal, view-only.** |
| `ReversalService.reverseMovement` | creates `is_reversal=1` row with `related_movement_id` + `reversal_group_id`; refuses to reverse a reversal or an already-reversed movement; store-IN reverses via `consumeFromStore` |

No discrepancy vs the audit descriptions. No backend changes were needed or made.

# Draft Delete Wiring

`Purchases.jsx` row (draft only) → fetch `getById` for context → `setDeleteTarget` → `ConfirmDialog` ("Delete Draft Purchase", label "Delete Draft") → `handleDeletePurchase` → `window.api.purchases.delete` → `purchases:delete` → `deletePurchase` → `saveDb` → toast + `load()`. Also available in the view-modal footer for drafts. Deleting the purchase currently open in the view modal closes that modal.

# Confirmed Cancel Wiring

Row (confirmed only) → fetch `getById` → `setCancelTarget` → `ConfirmDialog` ("Cancel Purchase") → `handleCancelPurchase` → `updateStatus(id,'cancelled')` → `cancelConfirmedPurchase` → reversal → toast + `load()`. Also in the view-modal footer for confirmed purchases; on success the open view modal is refetched so it shows the cancelled state + reversal note.

# UI Action Matrix

| Purchase Status | View | Delete | Cancel |
|---|---:|---:|---:|
| Draft | YES | YES (row + modal) | NO — not offered; backend rejects |
| Confirmed | YES | NO — backend rejects | YES (row + modal) |
| Paid | YES | NO — backend rejects (`CANNOT_DELETE_NON_DRAFT`) | NO — backend rejects (`invalidStateTransition`); paid is terminal |
| Cancelled | YES | NO — backend rejects | NO — not offered; backend rejects (`alreadyCancelled`) |

Confirmed rows also retain the existing **Paid** action (unchanged backend semantics). All rows retain View + Edit TP.

# Stock Reversal Verification

Traced `cancelConfirmedPurchase`: selects `movement_type='in' AND is_reversal=0` for the purchase → per movement checks no existing reversal + `store_stock >= quantity` → `reverseMovement` → `consumeFromStore` (store_stock − qty, `out` reversal row) → status `cancelled`. Original IN rows are never modified. Verified by test D: original preserved, reversal carries `is_reversal=1`, `related_movement_id`, `reversal_group_id`, `out`, qty 12; store 17 → 5.

# Double-Cancel Verification

UI: cancelled rows show no cancel action. Backend: `alreadyCancelled` thrown before any movement work. Test G: second cancel throws, reversal count unchanged, store_stock unchanged. Test F: same via explicit re-cancel.

# Error Handling

- `handleDeletePurchase`/`handleCancelPurchase`: `actionLoading` disables the confirm button (and Enter-to-confirm inside `ConfirmDialog`); failure → `toast.error(r.error)`, dialog stays open, target preserved, loading cleared; success → toast + close + `load()`.
- Backend rejections surface verbatim: `CANNOT_DELETE_NON_DRAFT`, `alreadyCancelled`, `invalidStateTransition`, `insufficientStock`, `ALREADY_REVERSED`, `entityNotFound`.
- Closing the dialog mid-operation does not interrupt the in-flight IPC; result still toasts.

# Refresh/State Consistency

After delete: `load()` refetches purchases/suppliers/inventory/lastRates; open view modal for the deleted id closes. After cancel: `load()` + open view modal refetched via `getById` (shows Cancelled + reversal note). No restart required.

# RBAC

`/purchases` route remains `['owner','manager']` (`App.jsx`) — unchanged, not broadened. IPC handlers carry no role checks — pre-existing app-wide posture, documented, not redesigned.

# Schema Verification

Zero schema changes. No migrations, tables, or columns added. `git diff database/` untouched by this task.

# Tests

New file `tests/purchase-lifecycle.test.js` — 12 tests, all passing:

| Test | Verifies |
|---|---|
| A | delete draft → purchase+items gone, store/counter/current unchanged, no movements, supplier+item intact |
| B | delete confirmed → rejected, preserved |
| B2 | delete paid → rejected |
| C | delete cancelled → rejected |
| D | cancel confirmed → stock restored, original IN kept, reversal metadata (`is_reversal`, `related_movement_id`, `reversal_group_id`, `out`) |
| E | cancel draft → rejected |
| F | cancel cancelled → rejected |
| F2 | cancel paid → rejected |
| G | double cancel → second rejected, no second reversal, no extra deduction |
| H | insufficient store stock → rejected, no partial reversal, still confirmed |
| I | mid-cancel failure (missing item) → rollback, still confirmed, zero reversals |
| J+K | cancel leaves `counter_stock` and `current_stock` untouched |

TP regression: `tests/tp-reconciliation.test.js` — **37/37 pass** (P1-A…H, P2-A…D intact, unmodified).

# Build

`npx vite build` — clean, 2676 modules, no errors.

# Test Results

- Focused: `purchase-lifecycle` 12/12 + `tp-reconciliation` 37/37 = **49/49**
- Full suite: **398 pass / 15 fail (413)** — identical 15 baseline failures (invariants ×6, migration ×3, backup ×1, phase3 ×3, phase4 ×1, phase6 ×1). Previous baseline 386/15 (401); delta is exactly +12 new passing tests. **Zero new failures.**

# Manual QA

Not executed — no GUI automation available. Checklist for operator run-through:

1. Save a draft purchase → Delete action visible on the row and in the view modal.
2. Click Delete → confirmation dialog shows supplier/invoice/TP/date/items/total.
3. Confirm → draft disappears; inventory stock unchanged.
4. Create + confirm a purchase → Cancel action visible.
5. Click Cancel → dialog warns that store stock will be reversed.
6. Confirm → status becomes Cancelled; store stock reduced by received qty.
7. Stock movements: original IN rows remain; `is_reversal=1` rows exist.
8. Cancel again → no action offered; IPC attempt rejected.
9. Delete a confirmed purchase → no action offered; IPC rejected.
10. Delete a cancelled purchase → rejected.
11. Cancel a draft → not offered; IPC rejected.
12. Reload app → statuses and stock persist.

# Known Limitations

- No IPC-level RBAC (app-wide posture, unchanged).
- `ConfirmDialog` message is a single text block (component limitation) — context is complete but not a grid.
- `markPaid` has no confirmation step (pre-existing behavior, out of scope).
- Paid purchases are terminal — no cancel path exists in the backend; documented, not invented.
- Manual QA checklist pending operator execution.

# Final Verdict

**YELLOW.** Every technical GREEN criterion is met: draft delete is safe and stock-free, confirmed cancel is atomic with full reversal semantics, double-cancel is prevented at both layers, `counter_stock`/`current_stock` untouched, all TP P1/P2 regressions pass, no new suite failures, clean build, zero schema changes. Held at YELLOW per the verdict rule — the required 12-step manual QA has not been executed in a running GUI. Once the checklist passes, this workflow is GREEN.
