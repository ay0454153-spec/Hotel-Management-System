# Reports Hub — End-to-End Audit
Date: 28 Oct 2026 · sarovar build · screen: `src/screens/Reports.jsx`

## TL;DR
- The Reports hub has **two kinds of tiles**: `key:` panels render **inside** `/reports` (17 of them, all with an "All Reports" back link), and `to:` tiles **navigate away** to other screens (**12 tiles**). That's why some "reports" leave the Reports screen.
- **Expense reports DO exist** — `Financial → Expense Register` opens `ExpensesPanel` in-screen with 6 tabs: Register / Daily / Monthly / Salary / Staff Payouts / Kitchen-wise. Backend verified wired (`electron/ipc/expenses.js`, preload `window.api.expenses`, route `/expenses`). Nothing missing — the tile was in the group all along.
- **No Esc-key back anywhere** in the reports flow — Esc exists only inside modals (45 hits, all modal/input scope). Report panels and navigated screens can only be left via mouse.
- Several tiles are **duplicates pointing at the same screen**, which looks broken ("three buttons that all open Bar Stock").

## Tile inventory — what navigates vs what stays

### Stays in-screen (`key:` → PANELS, all use `ReportShell` with `onBack`)
| Group | Panels |
|---|---|
| Sales | daily, category, items, bills, tables, area, payment, shift, eod, discount, ratechanges |
| Liquor | margin, brand |
| Stock | transfers, invval |
| Purchase | purchreg, supplier, directpurchases |
| Financial | eod (as "Daily Collection"), expenses, discount (dup), ratechanges (dup) |

### Navigates away (`to:` → leaves /reports entirely)
| Tile | Goes to | Note |
|---|---|---|
| Stock → Bar Stock | `/bar-stock` | ops screen, not a report |
| Stock → Kitchen Stock | `/kitchen-stock` | ops screen |
| Stock → Counter Stock | `/bar-stock` | **duplicate** of Bar Stock tile |
| Stock → Stock Movement | `/bar-stock` | **duplicate** — per-item history lives inside BarStock, no report |
| Purchase → Purchase / TP Details | `/purchases` | ops entry screen |
| Khata → Customer Outstanding | `/khata` | all 3 khata tiles hit the same screen |
| Khata → Khata Collections | `/khata` | dup |
| Khata → Customer History | `/khata` | dup |
| Ops → Live Kitchen | `/kitchen` | live queue — legit external |
| Ops → Live Bar | `/bar` | live queue — legit external |
| Ops → Kitchen & Bar History | `/history` | history screen |
| Excise → Daily Register | `/excise` tab=daily | 4 excise tiles navigate with tab state |
| Excise → Monthly Statement | `/excise` tab=monthly | |
| Excise → FL-3 Chatai | `/excise` tab=chatai | |
| Excise → FLR-4 | `/excise` tab=flr4 | |

### Label bug found while auditing
- `Operations → Shift History` tile uses `key: 'shift'` → opens the **Shift-wise Sales** panel, not a shift-history view. Same panel as `Sales → Shift-wise Sales` and Financial's duplicates. Either rename the tile or give it a real panel.

## What's missing as *reports* (currently only reachable via ops screens)
- **Khata**: Customer Outstanding, Collections, Customer History — no in-screen panels; all 3 dump into `/khata`.
- **Stock**: current godown/counter snapshot report, stock movement/audit log report — none exist as panels (`/bar-stock` is an ops grid, not a printable report).
- **Excise**: the 4 statutory registers live in the Excise screen; a thin "open in Reports" panel or embedded view would keep them in-hub.

## Back / Esc gaps
- `ReportShell` has the "All Reports" back link — every `key:` panel is fine for mouse users.
- **Esc does nothing** in panels; `Reports.jsx` has no keydown listener. Expected: Esc while a panel is open → back to hub.
- Tiles that navigate away (`/bar-stock`, `/khata`, `/excise`, `/history`, `/purchases`) have **no "back to Reports" affordance at all** — user must find the sidebar.

## Recommended changes (for the fix pass — not done yet)
1. **Esc → back**: one `keydown` listener in `Reports.jsx` — `Escape` while `activeReport` set → `setActiveReport(null)`; add `Esc` hint chip on the "All Reports" link.
2. **Stop navigating away**: convert these to in-screen panels using existing IPC —
   - Khata: `CustomerOutstandingPanel` (khata balances list + totals), `KhataCollectionsPanel` (collections by date range), `CustomerHistoryPanel` (bills per customer). Data exists via khata/billing IPC.
   - Stock: `StockSnapshotPanel` (godown + counter stock table, value, CSV — inventory.getAll), `StockMovementPanel` (movement audit log — movements already power BarStock history).
   - Excise: either a wrapper that embeds the Excise screen's report components inside a panel shell, or keep navigation but mark tiles clearly as "opens screen →".
   - Keep `/kitchen`, `/bar` (live ops queues) as external — but restyle those tiles as "Open screen" so they don't look like reports.
3. **Fix the Shift History label** (point to a real shift panel or rename to Shift-wise Sales).
4. **Kill duplicate tiles** — Counter Stock / Stock Movement → replaced by the new stock panels; Khata dups → replaced by real panels; Discount/Rate Changes in Financial are already `key:` dups of Sales tiles (keep or trim).
5. **Nothing to do for expenses** — verified present and wired end-to-end.
