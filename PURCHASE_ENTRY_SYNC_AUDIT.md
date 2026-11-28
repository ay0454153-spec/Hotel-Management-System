# Purchase Entry — Sync & UX Audit (Nov 28, 2026)

Screen: `src/screens/Purchases.jsx` + `src/components/purchases/*`
Backend: `electron/ipc/purchases.js`

## VERIFIED BUG — charges save but never count

`PurchaseSummary` computes `netTotal = subtotal − discount + TCS + extra` but ONLY
for the paper-invoice cross-check. Backend `purchases:create`
(`purchases.js:473-475`) does `total = subtotal` — **discount, TCS, extra
charges never enter `total_amount`**.

Consequences — everything downstream reads the WRONG total:
- **Summary "Balance"** (`PurchaseSummary.jsx:20`) = `subtotal − paid` — ignores
  all charges. Type ₹500 discount → balance stays inflated.
- **Supplier dues** (`purchases.js:840-841`) = `total_amount − paid_amount` —
  a discounted bill keeps asking for the un-discounted money.
- **Purchase History totals, payments (`payPurchase` line 53-54 `paid_amount`
  coverage check)** — all anchored to the charge-free subtotal.

The fields are write-only: stored in `purchases.discount_amount /
tcs_percent / extra_charges`, displayed in the cross-check, never used.

## UX issues

- **MENU column writes item master instantly.** `PurchaseItemsGrid` Menu cell /
  "+ ADD" calls `onMenuPrice` → immediate `menu_items` write or menu-item
  creation — while the bill is still a draft. Looks like bill data, mutates the
  item. This is the "MRP shows in the bill" confusion. Operator expects bill
  fields to behave like bill fields.
- **No round-off.** Operator needs a ₹-level adjustment in the charges block
  (paper bills are rounded); today the cross-check goes red on ±₹1.
- **Rate/total entry is already good** — total→rate derive, rate→total
  back-fill, last-rate anomaly flag, case×per-case qty math. Keep.
- **Kitchen lines** reuse the same workstation correctly (KITCHEN toggle, sky
  tint, TP hidden via `showTp`). **NTP/Direct** = `excise_exempt` toggle —
  posts stock, skips excise. Flows differ only where they should.

## Fix plan (backend + UI)

1. **charges-aware total** — in `purchases:create` AND `purchases:update`:
   `total_amount = subtotal − discount + tcsAmt + extra + round_off`.
   History/dues/balance fix automatically (they read `total_amount`).
2. **round_off column** — new `purchases.round_off` REAL (migration + schema
   guard like `excise_exempt`); add a Round-off input in the summary charges
   grid; `netTotal` and `total_amount` include it.
3. **Summary balance** — display `netTotal − paid` (labeled "Balance"), not
   `subtotal − paid`.
4. **Menu cell honesty** — keep the column (it's useful), but label clearly:
   tooltip stays, on save show toast "Menu price updated on <item> — not part
   of this bill". Optional: only render Menu column for linked lines (already
   true) — no behavior change needed if toast lands.
5. **Kitchen/NTP** — no structural change; pure-kitchen bill already hides TP.
   Pure-kitchen + no-liquor bill could also dim the Excise counter (already
   shows 0/N — polish only).

## Notes

- `menu_price` is intentionally NOT in the purchase payload — it's item-master
  data; correct, just needs the honesty cue.
- `purchases.kitchenBuy` is the separate KitchenStock daily-buy IPC — out of
  scope here.
- update() must mirror create() or editing a draft silently reverts the total.
