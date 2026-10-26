# Mobile Waiter PWA — Mockup Gap Audit & Build Plan (v2)

Source of truth for UI/UX: `Downloads\HotelBarDost Mobile (1).html` (3,245-line prototype).
Reference for data: `public/mobile/app.js` + the LAN IPC channels it already calls.

**Direction locked by user:** we are NOT building new capabilities — we display the
same data the desktop POS screen already has, arranged like the mockup.
Half/Full, sold-out, peg sizes, station, waiter name — all already in the DB/IPC.
Only table tile colors stay as the desktop palette (already shipped, user-approved).

## Verified: the data already exists

| Mockup shows | Real source (verified in code) |
|---|---|
| Waiter name / "You" badge on tile | `orders:getTableOrders` -> `user_name` (orders.js:152 LEFT JOIN users) |
| Elapsed "Sent 12m ago" | `tables:getAll` -> `order_created_at`; `bill_requested_at` on orders |
| Item count, bill-asked, billed, held | `tables:getAll` -> `item_count`, `order_status`, `bill_requested`; orders status |
| Half / Full / peg variants | Already separate `menu_items` rows (peg_size_ml, menu_item_prices tiers) — show as labelled items, no modifier system needed |
| Sold out | `menu:getItems` -> `is_available` |
| Bar vs Kitchen station | `menu:getItems` -> `is_liquor` / `liquor_family` |
| "Popular" tab | `menu:topItems` (30-day sold qty) exists |
| Rounds + ticket chips + Reprint | `kot:getHistory` / `bar:getHistory` per order; `kot:reprint` / `bar:reprint` exist |
| Send result (printed/failed) | `printWarning` already returned on send |
| Hold / bill request / transfer / cancel | `orders:setHold`, `orders:requestBill`, `orders:transfer`, `orders:cancel` all exist |
| Draft "only on this phone" | `state.drafts` localStorage already works |

## Verified: NOT in the data (exclude or defer)

- `veg` flag — **no column on menu_items** -> no veg-only filter (skip)
- Per-ticket `printed` persisted flag — only send-time `printWarning` -> tile "Not printed" badge needs a tiny host write (Phase B only)
- Guests count, modifier groups, QR/device pairing, dark mode, haptics — **out of scope** per user direction

## What the mobile app lacks today (pure UI gaps)

1. **Tables screen** — plain tiles under floor headings. Mockup: floor chips + counts, search field, All/Mine/Free/Needs-you segment, rich tiles (code, name, status pill, elapsed, item count, waiter name, N-unsent badge), skeletons, legend, resume-draft bar.
2. **Order screen** — flat draft + sent rows + button row. Mockup: status banners, "Not sent yet — only on this phone" draft block, sent items grouped into rounds with per-station ticket chips + Reprint, ⋯ actions sheet.
3. **Menu screen** — cat chips + search + flat list. Mockup: always-on search, Popular chip, station badge, sold-out tag, inline +/- stepper on added rows, sticky "Review N items - Rs T" bar.
4. **Review screen** — missing entirely. Mockup: line list + "Where the tickets print" station-split card + Discard.
5. **Send feedback** — silent toast + queue. Mockup: sending spinner -> result sheet listing each ticket (KOT/BOT, printed/failed, Reprint button), plus explicit error sheets (host down, conflict, already billed, on hold).
6. **Sheets instead of confirm()** — discard/logout/bill-request/transfer as bottom sheets with disabled-reason text.
7. **Shell** — no bottom tab bar; add Tables / Profile (sign-out + connection status). Activity tab deferred to Phase B (needs per-ticket printed flag to be useful).

## Keep ours — mockup doesn't have it

- Multi-order-per-table order picker (matches desktop multi-bill)
- Bills & Khata screens (`renderBills`, `payKhata`) — already built
- Table tile colors = desktop palette
- Drafts/outbox/idempotency plumbing — works, keep

## Build plan — display-side phases + one small host tweak

**A. Component kit (first, everything depends on it)** — port mockup CSS/components to vanilla JS: Sheet, Banner, Seg, Stepper, Chip, Pill, Tag, Empty, Skeleton, LiveChip, ActionList. Replaces confirm() and inline button rows.

**B. Tables screen** — floor chips + counts, search, All/Mine/Free/Needs-you seg, rich tiles (waiter name via user_name, elapsed from order_created_at, item count, N-unsent draft badge), skeletons, legend, resume-draft bar.

**C. Order screen** — banners (billed/held/bill-asked), draft block "Not sent yet", sent items grouped by round via kot/bar history with ticket chips + Reprint, actions sheet.

**D. Menu screen** — always-on search, Popular chip (menu:topItems), station badge, sold-out tag, inline steppers, sticky Review bar. Half/Full just render as normal items (they already are separate items).

**E. Review + Send** — review screen w/ station-split card + Discard -> send -> result sheet with per-station ticket outcomes + Reprint; error sheets for known failures.

**F. Sheets + shell** — bottom tab bar (Tables / Profile), sheet-based confirms, profile = sign-out + connection status + user card.

**G. Tiny host tweak (optional, last)** — persist `printed`/`print_failed` on kot/bar rows when printTicket returns -> enables Activity tab + "Not printed" tile badge. One column + one UPDATE, nothing else.

## Verification

- `node --check` + extend `_e2e_mobile.js`: tile badges, review screen, send-result sheet, reprint, filters, search.
- Real-phone pass on `http://<host>:4077/m/`; bump `sw.js` cache each phase.
- Keep the `window.*` export rule — every inline onclick name must be exported (lint check or grep gate).
