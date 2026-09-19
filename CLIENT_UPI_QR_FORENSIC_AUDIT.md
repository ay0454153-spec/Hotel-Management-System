# HOTELBARDOST OFFLINE UPI QR — AUDIT REPORT

**Date:** 2026-09-18
**Type:** Read-only forensic audit. No code, schema, migration, dependency, or data was modified.
**Scope:** Determine the smallest, safest, most elegant way to add a bill-specific UPI QR that the customer scans to pay, with the cashier manually confirming via the existing payment flow.

---

## 1. Executive Finding

**The UPI QR feature is already ~80% built.** This is not a greenfield addition — it is a small completion of an existing, dormant capability.

Already present and working in the codebase:

- **`qrcode@^1.5.4`** is an installed dependency (`package.json` line 23). Pure-JS, fully offline — no network, no native bindings.
- **UPI QR is already generated and printed on the thermal receipt** in `electron/ipc/billing.js` — in `printBillInternal` (lines 132-146), `billing:printBill` (427-441), and `billing:billToPDF` (540-549). It builds `upi://pay?pa={upi_id}&pn={payee}&am={grand_total}&cu=INR` and renders a 38mm `<img>` under a "SCAN TO PAY" heading in `buildReceiptHTML` (lines 1450-1456).
- **Merchant UPI config already exists and is editable**: `settings.upi_id` + `settings.upi_payee_name`, read by `getBillData` (lines 1198-1211) and editable in `Settings.jsx` under "UPI & eBill" (lines 233-239).
- **`'upi'` is already a first-class payment method**: `BillingTransactionService.completePayment` accepts it (`VALID_METHODS = cash|upi|card|khata`, line 455), routes it through `PaymentService.payBill`, and stamps `bills.payment_method='upi'`.
- **The renderer already has `settings.upi_id`** via `useSettingsStore` (`settings:getAll` returns every key→value).

**The single real gap:** there is **no on-screen QR shown before payment**. The QR only exists in the *print* path and only renders when `bills.payment_method === 'upi'` — which is set at `completePayment`, i.e. *after* the customer has already paid. For the client's scan-to-pay model (show QR → customer pays → cashier confirms), the QR must be visible **before** confirmation.

**Smallest safe change:** surface the already-generated QR **on screen** at the moment UPI is selected / the pay modal opens, then let the existing `completePayment(billId, 'upi')` record it. No new payment path, no migration, no new dependency.

---

## 2. Current Bill Lifecycle

Traced end-to-end (active screen is `PosScreen.jsx`, routed at `/pos/table/:tableId` and `/pos/quick/:quickType`; `TablesPOS.jsx` is the legacy un-routed twin):

| Step | File | Function | Input | Output | DB effect | Authoritative service |
|---|---|---|---|---|---|---|
| Generate bill | `src/screens/PosScreen.jsx` | `handleGenerateBill` | cart, totals, `payment_method` (default `'cash'`), `idempotency_key` | `billing:generateBill` IPC call | — | renderer |
| IPC | `electron/ipc/billing.js` | `billing:generateBill` (l.11) | data, print flag | `{success, billId, billNumber, orderId, printResult}` | — | — |
| Billing tx | `services/commercial/BillingTransactionService.js` | `generateBill` (l.140) | orderId/tableId, items, totals, paymentMethod, idempotencyKey | `{billId, billNumber, orderId, grandTotal}` | order→billed, table→billing, bill row, bill_items, stock OUT | **BillingTransactionService** |
| Bill row | `services/commercial/BillService.js` | `createBill` (l.72) | orderId, billNumber, totals, grandTotal, paymentMethod | `{billId, billNumber}` | INSERT bills | BillService |
| Bill number | `services/commercial/BillService.js` | `allocateNextBillNumber` (l.53) | prefix | `'BILL-0001'` | UPDATE bill_sequences | BillService |
| Line snapshot | `services/commercial/BillItemSnapshotService.js` | `createSnapshot` | billId, item fields | billItemId | INSERT bill_items | BillItemSnapshotService |
| Stock | `services/commercial/StockConsumptionService.js` | `consumeForBillItem` | billItemId | consumption | stock_movements OUT | StockConsumptionService |
| Print | `electron/ipc/billing.js` | `printBillInternal` (l.86) | billId | printResult | — | — |
| Pay | `src/screens/PosScreen.jsx` | `handleCompletePayment` (l.1347) | generatedBillId, paymentMethod | `billing:completePayment` IPC | — | renderer |
| IPC | `electron/ipc/billing.js` | `billing:completePayment` (l.192) | billId, paymentMethod, khata* | `{success, paymentId, tableStatus,...}` | saveDb | — |
| Payment tx | `services/commercial/BillingTransactionService.js` | `completePayment` (l.454) | billId, paymentMethod | `{paymentId, alreadyPaid, tableStatus}` | payments row, bills.paid_at, bills.payment_method, order→paid, table release | **BillingTransactionService** |
| Payment record | `services/commercial/PaymentService.js` | `payBill` (l.56) | billId, amount, method, reference | `{paymentId, status:'completed'}` | INSERT payments, UPDATE bills.paid_at | **PaymentService** |

**Key point:** payment is a *separate* step from bill generation. `generateBill` creates an **unpaid** bill (no `paid_at`); `completePayment` settles it. This separation is exactly what the QR flow needs — the bill exists (with an authoritative `grand_total`) before the customer pays.

---

## 3. Current Payment Architecture

| Piece | Location | Notes |
|---|---|---|
| `PaymentService` | `services/commercial/PaymentService.js` | `payBill`, `collectKhata`, `getBillState`, `getRemaining`, `getKhataOutstanding`, `refundPayment` |
| `payBill` | l.56 | Validates amount>0, not voided, not already-paid, not overpaying → INSERT payments `status='completed'` → sets `bills.paid_at` when fully covered |
| `completePayment` | `BillingTransactionService` l.454 | Atomic. `VALID_METHODS={'cash','upi','card','khata'}`. Non-khata → `payBill(remaining)` + stamp `payment_method`. Khata → no payment row (credit). Then order→paid + table release |
| `getBillState` | `PaymentService` l.38 / `BillService` l.29 | `unpaid | partially_paid | paid | refunded | voided` |
| `collectKhata` | `PaymentService` l.89 | Khata collection → payments row; outstanding = `grand_total − SUM(completed)` |
| Payment IPC | `electron/ipc/billing.js` | `billing:completePayment` (l.192), `billing:collectKhata` (l.831), `billing:cancelBill` (l.1162) |
| Preload | `electron/preload.js` l.58-77 | `billing.completePayment(billId, paymentMethod, khataCustomerName, khataCustomerId)` |
| `payments` table | `phase1_foundation_migrations.js` l.195 | `id, bill_id, order_id, amount, method, reference, status, created_at, completed_at, collected_by` |
| `bills` fields | `schema.js` l.96-128 | `bill_number UNIQUE, grand_total, payment_method, paid_at, is_voided, khata_status` |
| `orders.status` | `schema.js` l.75 | `open|held|billed|paid|cancelled` |

**Answers to Part 2:**

1. **Can the existing flow record `payment_method='upi'`?** **Yes, fully.** `completePayment` accepts `'upi'`, calls `payBill(method='upi')` which inserts `payments.method='upi'`, and stamps `bills.payment_method='upi'`.
2. **Where is `payment_method` represented?** `bills.payment_method` (TEXT) + `payments.method` (TEXT).
3. **IPC the renderer uses:** `billing:completePayment` → `window.api.billing.completePayment`.
4. **Cashier "complete payment" action:** Yes — "Complete Payment" button → pay modal → Confirm → `handleCompletePayment`.
5. **After payment:** payments row inserted, `bills.paid_at` set, `bills.payment_method` set, `orders.status→'paid'`, table released.
6. **Duplicate-payment protection:** Yes — `payBill` throws `billAlreadyPaid` when `completed >= grand_total`; `completePayment` short-circuits on `wasAlreadyPaid`.
7. **Bill cancelled:** `completePayment` throws `alreadyCancelled` if `is_voided` or order cancelled; `cancelBill` refuses if any completed payment exists.
8. **Already paid:** `completePayment` returns `{alreadyPaid:true}` (idempotent); `payBill` throws `billAlreadyPaid`.

---

## 4. Current UPI Handling

**Already implemented (print path only):**

```js
// electron/ipc/billing.js — in printBillInternal, printBill, billToPDF
if (bill.payment_method === 'upi' && bill.upi_id) {
  const QRCode = require('qrcode');
  const upiUrl = `upi://pay?pa=${encodeURIComponent(bill.upi_id)}` +
    `&pn=${encodeURIComponent(bill.upi_payee_name || bill.restaurant_name || '')}` +
    `&am=${Number(bill.grand_total).toFixed(2)}&cu=INR`;
  upiQrDataUrl = await QRCode.toDataURL(upiUrl, { margin: 1, width: 300 });
}
```

- `bill.upi_id` / `bill.upi_payee_name` come from `getBillData`'s `LEFT JOIN settings` on `key='upi_id'` / `'upi_payee_name'`.
- `buildReceiptHTML` renders it: "SCAN TO PAY" + `<img width:38mm>` + the UPI ID caption (lines 1450-1456).
- **Gate:** `payment_method === 'upi'`. Since `payment_method` is `'cash'` at `generateBill` (the method buttons only appear *after* `generatedBillId`), the first printed bill almost never carries the QR — it appears only on a **reprint/PDF after** `completePayment('upi')`.

**Not implemented:** any on-screen QR, any pre-payment QR, any `tn`/`tr` transaction reference in the payload.

---

## 5. Bill Identity & Amount Source

- **Internal identity:** `bills.id` (PK). Do **not** expose to the customer.
- **Human-readable identity:** `bills.bill_number` — `UNIQUE`, e.g. `BILL-0036`, already printed on the receipt. **Safe** to use as a payment reference (`tn` transaction-note) for cashier reconciliation in their UPI app.
- **Idempotency:** `generateBill` uses an `idempotency_key` (`crypto.randomUUID()` from renderer) recorded via `IdempotencyService` — prevents duplicate bills, unrelated to QR.
- **Amount source of truth:** `bills.grand_total` — **server-computed** in `BillingTransactionService.generateBill` via `TaxService.compute` (never trusts the frontend total). For a normal unpaid bill, QR amount = `grand_total` (₹1,500 → `am=1500.00`). For partial/Khata, outstanding = `grand_total − SUM(completed payments)` via `PaymentService.getRemaining`.

**Recommendation:** encode `am = bills.grand_total` (authoritative). Optionally add `tn = bill_number` so the merchant's UPI statement shows which bill was paid — a safe, human-readable reconciliation aid.

---

## 6. QR Generation Feasibility

- **A. Already supported?** **Yes** — `qrcode@1.5.4` is installed and already generates the receipt QR offline.
- **B. Generate with existing deps?** Yes — no new dependency needed.
- **C. New dependency required?** **None.** Do not install anything.
- **D. Where should generation live?** Two viable options:

  - **Recommended — Electron main via a small IPC** (`billing:getUpiQr(billId)`): reuses the *same* UPI-payload builder as the print path, returns `{ dataUrl, upiUrl, amount, billNumber }`. Benefits: single payload builder (no drift between screen & receipt), uses the **authoritative DB `grand_total`**, and avoids relying on `qrcode`'s browser bundle in the renderer.
  - **Alternative — renderer** (`import QRCode from 'qrcode'` in `PosScreen`): zero backend/IPC change; `qrcode` ships a browser build that Vite bundles (`toDataURL` uses canvas). Lighter, but duplicates the payload string in the renderer and uses the renderer-computed `grandTotal` rather than the DB value.

  **Verdict:** the IPC route is the more elegant, "native" fit — it centralizes the UPI payload and binds the QR to the persisted bill. The renderer route is the absolute-minimum fallback.

---

## 7. Printing Architecture

- **Mechanism:** hidden `BrowserWindow` → `loadURL(data:text/html,...)` → `webContents.print({silent:true, printBackground:true})`. HTML/CSS receipt, **not** PDF-first, **not** canvas — so `<img src="data:...">` prints cleanly.
- **Paper:** `thermal_paper_size` setting → `58mm` (52mm body) or `80mm` (72mm body). QR is `38mm` — fits both.
- **Image/SVG support:** Yes — the QR is already an embedded `<img>` data-URL.
- **Preview:** none — silent print.
- **Timing:** `generateBill` prints immediately post-commit (print failure never rolls back the sale). Reprint via `billing:printBill`; PDF via `billing:billToPDF`.
- **Reprint:** supported — regenerates the QR each time.
- **QR on printed bill:** already works when `payment_method='upi'`. Thermal layout is unaffected (QR is a self-contained block above the footer).

---

## 8. Current Payment UI

Active flow in `PosScreen.jsx` + `CartPanel.jsx`:

1. **Generate Bill** (F10 / button) → `generatedBillId` set → bill printed.
2. **Payment-method buttons appear** in `CartPanel` (lines 391-411): `cash`(Banknote) / `upi`(Smartphone) / `card`(CreditCard) / `khata`(BookOpen) → `onPaymentMethodChange`.
3. **"Complete Payment"** → `onOpenPayModal` → `setShowPayModal(true)`.
4. **Pay modal** (`PosScreen` l.1887): "Confirm Payment" — grand total + itemized breakdown + **Confirm** → `handleCompletePayment` → `billing:completePayment`. Enter also confirms (l.598); F9 opens (l.658).

**Where the QR fits naturally:** inside the pay modal when `paymentMethod === 'upi'` — show the QR + "Customer scans to pay ₹X" + a verify-first warning, above the existing Confirm button. (Alternative: inline in `CartPanel` when UPI is selected.) The post-payment `PaymentSuccessModal` already offers Print/Share — the receipt QR rides along there for free.

---

## 9. Merchant Configuration

- **Storage:** `settings` table (`key`/`value`). `upi_id` + `upi_payee_name` already read by `getBillData` and exposed to the renderer via `settings:getAll` / `useSettingsStore`.
- **Editable UI:** `Settings.jsx` "UPI & eBill" section (lines 233-239) — `UPI ID` + `Payee Name` inputs, saved via `settings:setMany`.
- **Answer (Part 8):** UPI ID should live in **existing application settings (option D)** — and it already does. No new config mechanism needed.
- **Client input still required:** the actual merchant VPA (e.g. `hotel@okhdfc`) and display payee name — these are business values only the client can supply. The fields exist; they just need real values.

---

## 10. Offline & Restart Analysis

- **Fully offline:** `qrcode` is pure JS — no network, no external API. The QR is a function of `(upi_id, payee_name, grand_total [, bill_number])` — all local.
- **Restart:** the QR is **deterministic** — regenerate on demand from `bill + settings`. **No need to persist a QR image** in the DB. A closed/restarted POS simply regenerates the identical QR when the bill's payment view is reopened.
- **No corruption risk:** QR generation writes nothing; payment state lives only in `payments`/`bills` via `PaymentService`.

---

## 11. Payment Verification Safety

**Core rule:** QR shown ≠ payment received. The architecture already enforces this — the QR is a *display artifact*; only `completePayment`/`payBill` mutates state, and only on an explicit cashier action.

To make the distinction unmistakable to the cashier (UX only, no logic change):

- Show the QR with a heading like **"Customer scans to pay ₹{grandTotal}"** and a sub-line **"Confirm only after verifying receipt in your UPI/bank app."**
- Label the confirm action **"Confirm UPI Payment Received"** (not a generic "Confirm") when `paymentMethod==='upi'`.
- Keep the existing two-step (select UPI → open modal → Confirm) so marking paid is always a deliberate click — never automatic on QR display.

**No automatic bank verification is introduced** — consistent with the offline-first rule.

---

## 12. Error/Edge-Case Analysis

| # | Scenario | Current architecture supports |
|---|---|---|
| 1 | QR shown, customer doesn't pay | Bill stays `unpaid`; cashier just doesn't confirm. Safe. |
| 2 | Customer scans then cancels | Same as #1 — no payment row. |
| 3 | Customer pays wrong amount | Cashier sees actual amount in their UPI app; confirms only if correct. Manual verification is the control. |
| 4 | Customer pays a different bill's QR | `tn=bill_number` (recommended) lets cashier match; without it, amount+payee still shown. |
| 5 | Cashier clicks UPI-PAID accidentally | Confirm modal + verify-first label mitigate; reversal path exists via `refundPayment`. |
| 6 | QR window closed | Reopen — QR regenerates identically. |
| 7 | Bill reopened later | `getBillState`/`getBilledOrder` restore it; QR regenerates from bill+settings. |
| 8 | Bill reprinted | `billing:printBill` regenerates QR (post-payment). |
| 9 | Same bill QR shown again | Deterministic — identical QR. |
| 10 | Bill already paid | `completePayment`→`alreadyPaid`; `payBill`→`billAlreadyPaid`. |
| 11 | Bill cancelled | `completePayment`→`alreadyCancelled`; `cancelBill` blocked if payments exist. |
| 12 | Customer scans old printed bill | QR encodes fixed `grand_total`; if already paid, cashier sees it paid — no double-record (`billAlreadyPaid`). |
| 13 | Two customers attempt payment | Each pays the merchant VPA; cashier reconciles by amount/`tn`. Only one `completePayment` succeeds. |
| 14 | Duplicate confirm click | Idempotent — `wasAlreadyPaid`/`billAlreadyPaid` guards. |
| 15 | POS restart after QR shown | QR not persisted; regenerated on demand. No state corruption. |
| 16 | Offline throughout | Fully supported — no network anywhere in the path. |

---

## 13. Creative UX Opportunities

| Idea | Classification |
|---|---|
| On-screen QR in the pay modal when UPI selected | **SAFE NOW** — the core gap; minimal UI + one QR source |
| "Scan to Pay ₹X" + bill number + merchant name beside QR | **SAFE NOW** — display only; data already available |
| `tn=bill_number` transaction-note in payload | **SAFE NOW** — one string param; aids reconciliation |
| "Confirm UPI Payment Received" verify-first label | **SAFE NOW** — labeling only |
| QR on printed receipt after UPI payment | **ALREADY DONE** — works today |
| Reprint bill with QR | **ALREADY DONE** — `billing:printBill` |
| QR available from bill history | **SAFE NOW** — regenerate on demand from bill+settings |
| Keyboard shortcut to open UPI payment | **SAFE NOW** — F9 already opens pay modal; could pre-select UPI |
| Dedicated large customer-facing QR view | **SAFE NOW** — a bigger modal/overlay; same data |
| Print a pre-payment "pay QR" slip on the bill | **REQUIRES DECISION** — payment_method unknown at generateBill; needs "always print when configured" or a print-QR action (client choice) |
| Auto UPI confirmation / bank webhook | **NOT RECOMMENDED** — violates offline-first + "never claim payment from QR" |
| Persisting QR image in DB | **NOT RECOMMENDED** — deterministic regeneration makes it needless |

---

## 14. Database Migration Decision

**NO MIGRATION REQUIRED.**

- QR is derived entirely from existing `bills.grand_total` + `settings.upi_id`/`upi_payee_name` (+ optional `bill_number`).
- `payments.method='upi'` and `bills.payment_method='upi'` already supported.
- No QR image needs persisting (deterministic regeneration).
- No new column, table, or key is needed for the core feature.

Persistence would only be needed if the client wanted to *log* "QR was shown" events — not required by the stated model.

---

## 15. Exact Files That Would Need Changes

### MUST CHANGE

**`electron/ipc/billing.js`**
- *Current responsibility:* billing/payment IPC + receipt/PDF rendering (already builds UPI QR for print).
- *Proposed change:* extract the UPI-payload builder into a small helper and add `billing:getUpiQr(billId)` returning `{ success, dataUrl, upiUrl, amount, billNumber, upiId, payeeName }` — reusing `getBillData` + `qrcode`. Reuse the same helper in the three existing print/PDF sites to remove the triplicated inline block.
- *Reason:* single source for the UPI payload + authoritative DB `grand_total`; feeds the on-screen QR.
- *Risk:* low — additive handler; print path unchanged in behavior.

**`electron/preload.js`**
- *Current responsibility:* exposes `window.api.billing.*`.
- *Proposed change:* add `getUpiQr: (billId) => ipcRenderer.invoke('billing:getUpiQr', billId)`.
- *Reason:* renderer access to the QR.
- *Risk:* none — additive.

**`src/screens/PosScreen.jsx`**
- *Current responsibility:* POS screen; owns `showPayModal`, `paymentMethod`, `handleCompletePayment`, `settings`.
- *Proposed change:* when `paymentMethod==='upi'` and the pay modal opens, fetch `window.api.billing.getUpiQr(generatedBillId)` and render the QR + "Scan to Pay ₹X" + bill number + a "verify in your UPI app before confirming" line; relabel confirm to "Confirm UPI Payment Received". No change to `handleCompletePayment` logic.
- *Reason:* the on-screen pre-payment QR — the actual feature gap.
- *Risk:* low — presentational; payment path untouched.

### OPTIONAL

**`src/components/pos/CartPanel.jsx`**
- *Possible enhancement:* show a compact QR inline in the billing panel when UPI is selected (alternative/complement to the modal).
- *Reason:* QR visible without opening the modal.
- *Risk:* low — presentational.

**`buildReceiptHTML` (in `billing.js`)**
- *Possible enhancement:* include `tn={bill_number}` in the UPI payload for reconciliation.
- *Reason:* merchant can match payment→bill in their UPI statement.
- *Risk:* none — additive payload param.

**`src/components/pos/PaymentSuccessModal.jsx`**
- *Possible enhancement:* show the QR post-payment (redundant — payment already done; receipt QR already covers print).
- *Risk:* low value; likely skip.

**No changes needed:** `PaymentService`, `BillingTransactionService`, `BillService`, `StockConsumptionService`, schema, migrations, `settings.js` IPC, `Settings.jsx` (UPI fields already exist), `main.js` (billing handlers already registered).

---

## 16. Test Plan

**QR generation**
- Valid `upi://pay` payload: correct `pa` (VPA), `pn` (payee), `am` (= `grand_total`, 2-dp), `cu=INR`.
- Optional `tn=bill_number` present and correct.
- Special characters in payee/VPA safely `encodeURIComponent`'d.
- `grand_total` sourced from DB bill (authoritative), not renderer.
- Zero/negative/missing amount → no QR / handled.
- Missing `upi_id` → no QR, graceful (screen shows "UPI ID not configured" hint; receipt prints without QR — already the behavior).

**Payment**
- Displaying QR does **not** mark the bill paid (no payments row, `paid_at` stays NULL).
- Cashier confirm → `completePayment` → `payments.method='upi'`, `bills.payment_method='upi'`, `bills.paid_at` set, `orders.status='paid'`.
- Amount recorded = `grand_total`.
- Duplicate confirm → `alreadyPaid`/`billAlreadyPaid`.
- Already-paid bill → protected.
- Cancelled/voided bill → `alreadyCancelled`.
- Stock untouched by payment (money-only path).

**Offline**
- QR generates with no network.
- No external API call anywhere.
- Restart → QR regenerates identically; bill/payment state intact.

**Printing**
- QR renders on receipt when `payment_method='upi'` (existing).
- Thermal 58mm + 80mm layout valid; QR scannable at 38mm.
- Reprint + PDF both carry the QR.

---

## 17. Client Inputs Required

- **Merchant UPI ID / VPA** (e.g. `hotel@okhdfc`) — goes in existing `settings.upi_id`.
- **Payee display name** — goes in existing `settings.upi_payee_name`.
- **QR placement preference:** on-screen only (recommended minimum), or also printed on the *pre-payment* bill (requires deciding "print QR on every bill" vs "only when UPI chosen").
- **Whether to include `bill_number` as the UPI transaction note** (recommended for reconciliation).
- **Confirm-button wording** preference (e.g. "Confirm UPI Payment Received").

Do **not** invent these values.

---

## 18. Risks / Blockers

- **None blocking.** The feature is a completion of existing capability, not new architecture.
- **Minor:** `qrcode` is used in main today; if the renderer-generation route is chosen, confirm Vite bundles `qrcode`'s browser build (it does — the package ships a browser field). The IPC route sidesteps this entirely.
- **Minor:** the printed-bill QR currently requires `payment_method='upi'` at print time; a *pre-payment* printed QR needs a client decision (§13/§17) — but the on-screen QR fully covers the stated model without it.
- **Watch:** keep the UPI payload builder in ONE place (main) so the on-screen and printed QR never drift.

---

## 19. Final GO / NO-GO

**GO.**

The smallest safe implementation is a **completion of the existing dormant UPI QR path**:

1. Add `billing:getUpiQr(billId)` IPC (+ preload) that returns the QR data-URL built from the authoritative bill — reusing the exact payload logic already in the print path.
2. Render that QR in the `PosScreen` pay modal when `paymentMethod==='upi'`, with a "verify before confirming" prompt.
3. Cashier confirms via the **unchanged** `completePayment(billId,'upi')` → `PaymentService.payBill`.

**No migration. No new dependency. No new payment path. No internet. No automatic payment claims.** QR stays a display/initiation concern; `PaymentService` stays the sole payment authority. Fully consistent with the offline-first V2 architecture.

**Awaiting explicit authorization before any implementation.**
