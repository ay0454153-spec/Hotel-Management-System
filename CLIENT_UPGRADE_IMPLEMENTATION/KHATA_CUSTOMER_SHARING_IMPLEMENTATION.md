# KHATA + CUSTOMER + BILL SHARING — IMPLEMENTATION REPORT

Production-ready implementation of the gaps documented in
`KHATA_CUSTOMER_BILL_SHARING.md`. Manual sharing only — no WhatsApp/SMS API,
no auto-send, no CRM, no historical-data mutation beyond additive migrations.

---

## 1. Schema — migration 25 (`database/db.js`, `database/schema.js`)

Additive only; guarded by `hasColumn` so it is idempotent and safe on any DB.

- `customers.updated_at` (TEXT, nullable) — set on every update.
- `customers.is_active` (INTEGER, default 1) — lifecycle flag.
- `bills.customer_name` / `customer_phone` / `customer_address` (TEXT, nullable)
  — immutable snapshot of the customer at bill time.
- `schema.js` updated to parity (fresh installs get the same columns).

## 2. Khata accounting — `services/commercial/PaymentService.js`

- `collectKhata` no longer mutates `bills.grand_total`. The original bill amount
  is preserved; **outstanding = grand_total − SUM(completed payments)**.
- Partial collection inserts a `payments` row and leaves the bill `pending`;
  full collection flips `khata_status='collected'` + `collected_*` fields.
- Over-collection (`PAYMENT_EXCEEDS_TOTAL`) and double-collection
  (`ALREADY_COLLECTED`) still rejected.
- New `getKhataOutstanding(billId)` helper.
- Fixed a variable shadowing bug: a local `alreadyCollected` was shadowing the
  imported `alreadyCollected` error factory → TDZ `ReferenceError`. Renamed to
  `collectedSoFar`.

## 3. Khata summary — `electron/ipc/billing.js` `billing:getKhataSummary`

- Groups pending bills by **`customer_id` when linked**, else by **normalized
  legacy `khata_customer_name`** (lowercase + trim). Two different
  `customer_id`s never merge even with identical names; a legacy name is never
  auto-linked to a customer.
- Each group exposes `customer_id`, `customer`, `phone`, `address`, `linked`,
  `bill_count`, `total_amount` (sum of per-bill outstanding), `oldest_bill`,
  and `bills[]` (each with `outstanding` + `collected`).
- The `customers` JOIN and `bills.customer_id` column are guarded so the
  handler still works on pre-migration-25 databases.

## 4. Customer IPC — `electron/ipc/customers.js` + `electron/preload.js`

- `customers:getById` — single customer incl. `is_active`, `created_at`.
- `customers:history` — all bills for a customer with `collected` +
  derived `outstanding` and a nested `payments[]` (one query per bill, no N+1
  at the IPC layer).
- `customers:update` now stamps `updated_at`.
- Preload: `customers.getById`, `customers.history`.

## 5. Bill creation snapshot — `services/commercial/BillService.js`

- `createBill` now writes `customer_id` **and** the immutable
  `customer_name`/`customer_phone`/`customer_address` snapshot, copied from the
  order's linked customer. Guarded so it no-ops on schemas lacking the columns.
- Snapshot survives later customer-profile edits (verified by test).

## 6. Receipt identity — `electron/ipc/billing.js`

- `billing:getBill` and `getBillData` now `COALESCE(b.customer_*,
  o.customer_*)` so the receipt prefers the immutable bill snapshot and falls
  back to the order's free-text only when no snapshot exists. `customer_address`
  is also selected.

## 7. Bill PDF — `billing:billToPDF`

- Reuses `getBillData` + `buildReceiptHTML` (the single receipt renderer) in a
  hidden `BrowserWindow`, calls `webContents.printToPDF`, then a save dialog.
  Returns `{ success, filePath }` or `{ cancelled: true }`. Preload:
  `billing.toPDF`.

## 8. Share helpers — `src/utils/billShare.js` (pure, testable)

- `normalizeIndianPhone` — strips non-digits, drops leading `0`, prepends `91`
  for 10-digit local numbers, keeps an existing `91`/`+91`, returns `null` for
  implausible input.
- `buildBillShareText` — concise plain-text bill summary (restaurant, bill #,
  date, total, payment method). No address/PII beyond the bill itself.
- `waMeUrl` → `https://wa.me/<num>?text=…`; `smsUrl` → `sms:<num>?body=…`.
  Both return `null` without a valid phone so callers can disable the button.

## 9. Bill-completion UI — `src/screens/TablesPOS.jsx`

- On payment success a `completedBill` state is captured and a **Bill Complete**
  modal shows Print / Share Bill (PDF) / WhatsApp / SMS.
- WhatsApp & SMS open the native app prefilled via `openExternal` — the cashier
  reviews and taps Send. Both are **disabled** when there's no valid customer
  phone, with a hint to add one.
- All share actions are post-commit and non-blocking — a share failure never
  affects the completed bill.

## 10. Khata UI — `src/screens/Khata.jsx`

- Customer list keyed by a stable group key (`id:<customer_id>` or
  `name:<normalized>`); shows phone for linked customers; search matches name
  or phone.
- Bill cards show **outstanding** (amount due) with the original total when
  partially collected; partial-payment input caps at outstanding and computes
  remaining against it.
- Collect toast uses the group's display name + collected amount.

## 11. Privacy

- Removed the `console.log` that dumped full Khata data (names/phones); now
  logs only aggregate counts. No other PII-bearing debug logs remain in the
  touched paths.

## 12. Tests — `tests/khata-customer-sharing.test.js` (17 cases)

- Share helpers: phone normalization (5), share text, wa.me, sms URLs.
- Khata accounting: `grand_total` immutable, outstanding derived.
- Grouping: `customer_id` primary, distinct ids never merge, legacy name
  normalization.
- Snapshot: populated on create, immutable across profile edits, returned by
  `getBill`.
- Customer IPC: `getById`, `history` with derived outstanding + payments.
- `tests/phase8.payment-khata.test.js`: two assertions updated — they asserted
  the old `grand_total`-mutation bug; now assert immutability.

## 13. Verification

- `npx vitest run` — **241 passing, 10 failing**. The 10 are the pre-existing
  baseline failures (`backup`, `invariants`, `migration`) — unchanged.
- `npx vite build` — clean (2647 modules).

## Out of scope (per spec)

No WhatsApp/SMS API or auto-send, no CRM/duplicate customer tables, no
historical-data mutation beyond additive migrations, no name-based
auto-merging, no unrelated redesign.
