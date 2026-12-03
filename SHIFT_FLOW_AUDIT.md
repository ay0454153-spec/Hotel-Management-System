# Shift / Cash Drawer / Day-Close Flow Audit

**Date:** 2026-12-01 · **Scope:** shift open→settle→handover, End of Day panel, cash drawer sync · **Audited against:** live `hotel-deepali` DB (`%APPDATA%\samindra\clients\hotel-deepali\samindra.db`) · **No code changed.**

---

## 1. "Where is shift open?" — Direct answer

**Nothing is turned off. Shift #3 is open right now** — opened today 01-Dec 17:12:57 by Tushar Bhosale, float ₹1,000.

There is **no dedicated "Shift" screen** — by design the entire day/cash ritual lives in one place:

**Reports → "End of Day" tile (Daily group) = "Daily Collection" tile (Financial group)** — both open `EodPanel.jsx`. The old separate `ShiftCashModal` popup was deleted; its job moved into the EOD card.

### Every way in (verified in code)

| Entry point | File | What it shows |
|---|---|---|
| TopBar chip — every screen that renders `TopBar` | `src/components/TopBar.jsx:192-211` | Green **"Shift Open"** chip when running, amber **"Open Shift"** when not → `/reports {report:'eod'}` |
| POS header chip | `src/screens/PosScreen.jsx:3399-3406` | Emerald **"Shift"** / gray **"Open Shift"** → same destination |
| Reports hub tiles | `src/screens/Reports.jsx:89,128` | "End of Day" + "Daily Collection" |
| Past-shift list | `TablesScreen.jsx` → `ShiftHistoryModal` | History only |

### Why it might *look* missing — the three honest causes

1. **Expecting a screen, not a chip.** Open/settle is inside the EOD panel now; there is no standalone route.
2. **`loadCurrentShift` silent-fails to "Open Shift"** (`TopBar.jsx:42-49`). If the IPC call throws, the chip renders **amber "Open Shift" even while a shift is open** — a failure looks identical to "no shift". Same silent-null pattern in `PosScreen.jsx:444-449`.
3. **Date gate.** `showLiveShift` (`EodPanel.jsx:250`) only shows the running card when `eodDate >= shift opened date`. Viewing a past date shows "No shift running" even though a shift IS running. Settle button only exists on today's view (`:791`).

**Stale-build caveat:** if the running app predates the TopBar chip, Ctrl+R (renderer) picks up UI changes; `electron/` changes need a full restart.

---

## 2. Flow audit — verified on live DB

### Model: continuous shifts ("the drawer never sleeps")
`shifts:close` (`electron/ipc/shifts.js:74-189`) in ONE transaction: settles the shift → auto-inserts the next shift with `opening_cash = cash_carried`. A shift may run for days; close is a cash handover, not a hard day boundary.

### Checklist — all PASS

- **[✓] Single open shift** — `shifts:open` rejects when one is open; DB confirms exactly 1 open row, no ghosts.
- **[✓] Float continuity** — every shift's `opening_cash` = previous close's `cash_carried`. **0 mismatches** across all 3 shifts (#1 carried 50,000 → #2 opened 50,000; #2 carried 1,000 → #3 opened 1,000).
- **[✓] Drawer math replay drift = 0.00** — recomputed `opening + cash payments (ledger, refunds net negative) − cash expenses` per shift window equals stored `expected_closing_cash` exactly on both closed shifts.
- **[✓] Window rule** — stats window starts at previous close, not this open; gap-time bills absorb into the next shift. **0 paid bills outside every shift window.**
- **[✓] Cash-out linking** — `expenses:create` stamps `shift_id` of the open shift for cash rows (`expenses.js:100-104`); unlinked rows in-window still swept in (`shifts.js:327-335`). No double-count possible.
- **[✓] Close is atomic** — settle + successor insert in `BEGIN IMMEDIATE`; double-close guarded; `flushDbNow` lands it on disk; validated backup → `backups/shifts/` + cloud outbox enqueue.
- **[✓] Khata never reads as cash** — `khata_pending` split out of the payment breakdown in both `getStats` and `endOfDay`; khata collected later lands on the collection day's ledger (payment `created_at`), which is correct.
- **[✓] Denominations** — note-wise count saved as `shifts.cash_denoms` JSON, merged into the Cash Book CSV/doc.
- **[✓] EOD data** — `reports:endOfDay` returns `dayShifts[]` (all shifts overlapping the date) + per-shift `payment_breakdown`; the card lists "Settled earlier" sessions under the live card.
- **[✓] Permissions** — `shifts:*` open/close/stats gated `roles: OMC + perm pos.shift`; `getCurrent`/`getById` ungated (read-only status); `reports:endOfDay` OMC + `screen.reports`. Owner path is clean.

---

## 3. FINDINGS — the money story (real data, not a code bug)

Replaying the code's own formula reproduces the stored numbers exactly — so these variances are **physical drawer shortfalls as recorded at settle time**, not a miscalculation:

| Shift | Window | Expected | Counted | Variance | Took home | Carried |
|---|---|---|---|---|---|---|
| #1 | Nov 14 → Nov 30 | ₹77,858.36 | ₹50,000 | **−₹27,858.36** | ₹0 | ₹50,000 |
| #2 | Nov 30 → Dec 1 | ₹51,841.00 | ₹5,000 | **−₹46,841.00** | ₹4,000 | ₹1,000 |
| #3 | Dec 1 → now | ₹1,000 (live) | — | — | — | open |

- **Two consecutive large unexplained drops (~₹27.8k + ~₹46.8k).** On #2 the drawer supposedly held a ₹50,000 float + ₹1,841 cash sales, but only ₹5,000 was counted and ₹4,000 was recorded as taken home — **~₹46,841 left the drawer with no recorded cash-out and no take-home entry.**
- Composition (replayed): #1 = ₹89,899 cash sales − ₹12,040.64 cash expenses → ₹77,858 expected. #2 = ₹50,000 float + ₹1,841 sales − ₹0 expenses → ₹51,841 expected.
- Likely causes (data-level, code can't distinguish): cash physically removed without using "+ Cash Out"/"To Owner", a wrong typed count, or the #1 count of ₹50,000 itself being aspirational (it was already ₹27.8k short of expected).
- **Client must reconcile against the physical drawer/cash book.** Today's live drawer shows ₹1,000 float + ₹0 cash sales so far (5 bills / ₹3,846 today, all non-cash or in other methods — cash payments today: ₹1,841, recorded under #2's window before its close at 17:12:57 and #3's window after).

## 4. Minor observations (not bugs)

- **TopBar silent-fail** (§1.2): a failed `getCurrent` masquerades as "no shift". Cosmetic, but it's the one path that can literally hide an open shift.
- **`sidebar_hidden` = `["/ntp-stock"]`** in live settings — unrelated to shift visibility, noted only because sidebar customization exists.
- `shifts:lastFloat` correctly prefills the start float from the last `cash_carried` (₹1,000 → would prefill on a fresh start).
- `pos.shift` perm gates open/close — if a waiter role ever lacks it, Start Shift toasts an error rather than failing silently (correct).

## 5. Recommended actions (no code committed)

1. **Show the user where it lives:** top-right **"Shift Open"** chip (green) on any screen → opens Reports → End of Day → "Shift & Cash" card. Settle = red "Settle Cash" button, today only.
2. **If the chip still shows "Open Shift" while open** — Ctrl+R the renderer first; if it persists, the IPC call is throwing (silent-catch hides the reason — worth a console log if it recurs).
3. **Reconcile the two variances with the client** — ₹74,699.36 cumulative shortfall across #1+#2. Check physical drawer + their paper cash book against `backups/shifts/` snapshots.
4. **Ops habit to suggest:** any cash leaving the drawer mid-day should go through "+ Cash Out"/"To Owner" on the EOD card so it stops showing as variance.

*Audit script:* `scripts/_audit_shift_flow.js` — replays the drawer math per shift, checks float continuity, window coverage, ghost opens, and relevant settings. Re-runnable on any client DB path.
