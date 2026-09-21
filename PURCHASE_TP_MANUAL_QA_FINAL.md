# Purchase + TP Workflow — Final Manual QA Gate

**Date:** 2026-09-19 · **Type:** Acceptance verification · **Verdict: YELLOW**

---

# Environment

| Field | Value |
|---|---|
| App version | samindra 1.0.0 (dev build, `npm run dev`) |
| Database | `%APPDATA%\samindra\samindra-qa-copy.db` — byte copy of the live `samindra.db` (436 KB, schema v28, 71 pre-existing movements). **Live DB never opened or mutated.** |
| OS | Windows (Node v22, win32) |
| Method | **Programmatic service-layer execution** — real `PurchaseService`, `ReversalService`, `StockService`, `commitTpPurchases` run against the real DB copy via `scripts/_qa-purchase-lifecycle.js`. GUI-only observations verified statically in source; live GUI instance already running for operator confirmation. |
| GUI automation | Not available for Electron windows — data-layer evidence substituted for all stock-integrity assertions |

# Test Results

| Test | Result | Evidence |
|---|---|---|
| Create draft | PASS | purchase id=3 status=draft, listed |
| Delete draft | PASS | purchase+items removed; store 5→5, counter 4, current 9; movements 71→71 |
| Confirm purchase | PASS | store 5→17 (+12); counter 4; current 9; IN movement id=72 qty=12 |
| Cancel confirmed | PASS | status=cancelled; store 17→5; counter 4; current 9 |
| Reversal movement | PASS | original IN id=72 intact; reversal id=73 type=out, is_reversal=1, related_movement_id=72, reversal_group_id=rev-359b22b9… |
| Double cancel | PASS | 2nd threw "already been cancelled"; reversals=1; store=5 |
| Delete confirmed | PASS | threw "is 'confirmed' and cannot be deleted"; purchase preserved |
| Delete cancelled | PASS | threw "is 'cancelled' and cannot be deleted"; history + reversal preserved |
| Cancel draft | PASS | threw "Invalid order state transition from 'draft' to 'cancelled'"; draft intact, 0 movements |
| Insufficient stock | PASS | threw "Insufficient stock for item 520: available 3, requested 12"; still confirmed; store=3; reversals=0; original IN intact |
| Reload persistence | PASS | reopened export: cancelled stays cancelled, confirmed stays confirmed, store=3, reversal persists, deleted draft absent |
| TP regression smoke | PASS | create_new + stale match → line→new item 521 (stale item 1 ignored); commit added 0 movements; confirm: new item 0→6, stale 0→0 |

**12/12 PASS** — `scripts/_qa-purchase-lifecycle.js` exit 0.

# Stock Before/After Evidence

| Step | store_stock | counter_stock | current_stock |
|---|---:|---:|---:|
| Baseline (QA item) | 5 | 4 | 9 |
| After draft create | 5 | 4 | 9 |
| After draft delete | 5 | 4 | 9 |
| After confirm (+12) | 17 | 4 | 9 |
| After cancel | 5 | 4 | 9 |
| After insufficient-stock cancel attempt | 3 (drained) | 4 | 9 — unchanged, no partial reversal |

`counter_stock` and `current_stock` never moved at any step.

# Reversal Evidence

- Original IN movement id=72 (qty 12, `in`, `is_reversal=0`) — **unchanged after cancel**
- Reversal id=73: `movement_type=out`, `is_reversal=1`, `related_movement_id=72`, `reversal_group_id=rev-359b22b9-4b70-4eb1-b84a-93648548a89f`
- Exactly one reversal per purchase; second cancel attempt produced zero additional rows

# TP Regression Evidence

`commitTpPurchases` with `create_new:true, inventory_item_id:null, match:{id:1}` (stale preview match — the exact P1 hostile payload):

- New `inventory_items` row id=521 created; purchase line points to **521**, not 1
- Commit created **zero** stock movements (draft only)
- `confirmPurchase` → new item store 0→6; stale item store 0→0 (untouched)

P1 protection confirmed against the real DB.

# UI/UX Observations

Verified statically in `Purchases.jsx` (live observation pending operator):

- **Action matrix** — draft: View/Edit-TP/Confirm/Delete; confirmed: View/Paid/Cancel; paid & cancelled: View/Edit-TP only. Matches backend policy exactly.
- **Dialogs** — "Delete Draft Purchase" (label "Delete Draft") and "Cancel Purchase" both render supplier · invoice · TP · date · item count · total; cancel dialog states store stock is reversed via reversal movements.
- **Loading/double-click** — `actionLoading` disables the confirm button and Enter-to-confirm inside `ConfirmDialog`.
- **Refresh** — delete closes the open view modal; cancel refetches it; both call `load()`.
- **Errors** — backend messages surface verbatim via `toast.error`; dialog stays open on failure.

# Defects

None found.

# Known Limitations

- GUI-only checks (dialog rendering, toast appearance, button states, double-click feel) verified statically — operator confirmation on the running instance remains.
- No IPC-level RBAC (app-wide posture, unchanged).
- Paid purchases are terminal by backend design — no cancel path exists or was invented.
- QA rows on the copy are tagged `QA-*-DELETE-ME`; the copy itself is disposable.

# Operator GUI Checklist (remaining, ~10 min on the running instance)

1. Purchases → draft row shows Delete; confirmed shows Cancel; paid/cancelled show neither.
2. Delete a draft → dialog shows supplier/invoice/TP/date/items/total → confirm → toast + row gone.
3. Confirm a draft → status Confirmed → Cancel → dialog warns of stock reversal → confirm → status Cancelled.
4. Re-open the cancelled purchase → view modal shows "stock was reversed" note.
5. Reload app → states persist.

# Final Verdict

**YELLOW.** Every critical stock-integrity assertion passed with real-database evidence: draft deletion is stock-free, confirmed cancel reverses atomically with correct movement metadata, double-cancel and insufficient-stock are rejected without partial mutation, paid/cancelled/draft boundaries hold, persistence verified across save+reopen, and the TP P1 create-new protection holds against the hostile stale-match payload. Held at YELLOW per the gate rule — live GUI observation of dialogs/toasts/buttons is the only remaining check. Once the 5-step operator checklist above passes on the running instance, this workflow is **GREEN**.
