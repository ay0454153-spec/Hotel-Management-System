# KHATA / CUSTOMER / BILL SHARING — CURRENT STATE + GAPS + PROPOSAL

Audit date: 2026-09-17. Branch `client-upgrade`. **Audit + proposal only — no code changed.** Baseline 224 passed / 10 pre-existing failures. Statuses: **EXISTS / PARTIAL / MISSING / DEFECTIVE / PROPOSED**.

> Sharing model: **manual share via native-app popup.** No WhatsApp/SMS API, no auto-send, no OTP. Tapping Share/WhatsApp/SMS opens the customer's app with the bill prefilled — the cashier adjusts and taps Send. That's it.

---

## PART 1 — CURRENT STATE (evidence)

### 1. Customer data model

`customers` (schema.js): `id` PK, `name` NOT NULL, `phone` '', `address` '', `permit_holder` 0/1, `permit_number`, `notes` '', `created_at`.
- **MISSING**: `updated_at`, `is_active`/status, `email`, `gstin`. No soft-delete.
- **EXISTS**: id, name, phone, address, permit_holder, permit_number, notes, created_at.

`orders`: `customer_id` → customers (SET NULL) + free-text snapshot `customer_name`, `customer_phone`, `delivery_address`.
`bills`: `customer_id` → customers (SET NULL, mig 24), `khata_customer_name` (free-text), `khata_status`, `collected_at/by`, `collection_method`.
`payments` (phase1 mig): `bill_id`, `order_id`, `amount`, `method`, `reference`, `status`, `created_at`, `completed_at`, `collected_by`.
`settings`: key/value (restaurant name/address/phone/gstin, receipt footer, UPI id).

### 2. Customer IPC

`electron/ipc/customers.js` → `window.api.customers`:
- **EXISTS**: `search` (name OR phone LIKE, limit 25), `list` (200), `create`, `update`.
- **MISSING**: `getById`, `delete`/`deactivate`, `history` (bills/khata per customer).

Trace: `TablesPOS`/`Khata` → `window.api.customers.*` → `ipcMain.handle('customers:*')` → `getDb()` → `customers`.

### 3. POS customer workflow (TablesPOS.jsx)

- **New customer**: name+phone(+address/permit) → `customers:create` → `customer_id` → `orders:updateCustomer`. **EXISTS**.
- **Existing**: `searchCustomers` → `customers:search` → `selectCustomer` autofills + sets `customer_id`. **EXISTS**.
- **Duplicate names**: all matches listed with `name · phone`; name is NOT unique. **EXISTS**.
- **Phone search**: `customers:search` matches `phone LIKE`. **EXISTS**.
- **Address**: via `delivery_address` + `customers.address`. **EXISTS**.
- **Persistence**: `orders.customer_id` on create/update; `bills.customer_id` from `orders.customer_id` (guarded). **EXISTS**.
- **Reopen**: order re-reads `customer_id`. **EXISTS**.

### 4. Khata workflow

- **Identity**: `getKhataSummary` groups by **`khata_customer_name`** (free-text, `COALESCE 'Unknown'`, case-insensitive trim). `bills.customer_id` stored but **NOT used** for grouping. **PARTIAL**.
- **Outstanding**: `bills.grand_total` is the live outstanding. **DEFECTIVE** — partial collection **mutates `grand_total` down** (`UPDATE bills SET grand_total = remaining`); original total lost.
- **Collection**: `PaymentService.collectKhata` — validates pending/not-voided/not-collected, inserts a `payments` row (reference = khata_customer_name); full → `khata_status='collected'`, partial → `grand_total=remaining`. **EXISTS**.
- **History**: `byCustomer` bills grouped by name + `recentlyCollected`. **EXISTS** (name-keyed).
- **Same name → separate entries**: two different "Ramesh" **merge**; same person typed differently ("Ramesh"/"Ramesh Patil") **splits**. **DEFECTIVE** — free-text identity unreliable.
- **Phone/address**: **NOT used** in Khata. **MISSING**.

### 5. Bill → customer / receipt

- `bills.customer_id` populated from `orders.customer_id`. **EXISTS**.
- `billing:getBill` selects `b.*, o.notes, t.*, u.name, settings.*` — does **NOT** join `customers` or select `o.customer_name`/`customer_phone`. **DEFECTIVE**.
- `buildReceiptHTML` uses `bill.customer_name || bill.khata_customer_name || 'Walk-in'` + `bill.customer_phone` — both **undefined** for non-khata bills → receipt shows "Walk-in" even when a customer is linked. **DEFECTIVE**.

### 6. Receipt / eBill / sharing artifacts

- **Print**: `buildReceiptHTML` → hidden `BrowserWindow` → `webContents.print()`. `billing:printBill` re-prints. **EXISTS**.
- **Preview / PDF / save / export**: none. **MISSING**.
- **eBill**: `TablesPOS` builds a `wa.me` link with a **plain-text** item list (not receipt HTML) — quick orders with a phone only. **PARTIAL**.
- **Share / SMS / navigator.share**: none. **MISSING**.

### 7. Share capability (repo-wide)

- **EXISTS (open-only)**: `wa.me/<phone>?text=<msg>` via `window.api.app.openExternal` → `shell.openExternal` (main.js:498). Opens WhatsApp prefilled — does **NOT** auto-send. Used by eBill + ContactSupport.
- **MISSING**: `sms:` URI, `navigator.share`, any WhatsApp/SMS provider, auto-send.

### 8. Privacy / data safety

- Phone/address **plaintext** in `customers`; included in DB backups. No field-level access control — any role can list/search.
- Debug logs emit `khataCustomerName`/customer names. Receipt prints name+phone when present.
- **Note**: keep phone/address off the printed receipt unless needed; scrub PII from debug logs.

---

## PART 2 — GAP MATRIX

| Area | Capability | Status |
|---|---|---|
| Customer | id/name/phone/address/permit/notes/created_at | EXISTS |
| Customer | updated_at, is_active, email, gstin | MISSING |
| Customer | getById / delete / history IPC | MISSING |
| POS | search name+phone, create+attach, dup-name, persist, reopen | EXISTS |
| Khata | customer identified | PARTIAL (name-keyed, customer_id unused) |
| Khata | outstanding amount | DEFECTIVE (grand_total mutated) |
| Khata | partial + full collection, payments row | EXISTS |
| Khata | history consolidated by customer | PARTIAL (name-keyed) |
| Khata | same-name handling | DEFECTIVE (merge/split errors) |
| Khata | phone/address used | MISSING |
| Bill | customer_id on bill | EXISTS |
| Bill | receipt shows linked customer | DEFECTIVE (shows Walk-in) |
| Bill | immutable customer snapshot | MISSING |
| Receipt | print | EXISTS |
| Receipt | preview / PDF / export | MISSING |
| Share | WhatsApp click-to-chat | PARTIAL (eBill, quick orders only) |
| Share | SMS / generic share / PDF share | MISSING |
| Share | auto-send | MISSING (needs provider — out of scope) |
| Privacy | access control, PII in logs | MISSING / DEFECTIVE |

---

## PART 3 — PROPOSED DATA MODEL (smallest change, no new tables)

- **customers**: add `updated_at`, `is_active` (soft-delete). Reuse existing table — no CRM.
- **bills**: add immutable snapshot `customer_name`, `customer_phone` so receipts/history survive customer edits/deletes. Keep `customer_id` as the link.
- **Khata**: group by `customer_id` when present, else `khata_customer_name`. Add `customers:history` (bills + payments per customer).
- **Outstanding**: stop mutating `grand_total`; outstanding = `grand_total − SUM(payments)`. (Or keep a separate `khata_balance` column — pick one, don't mutate the bill total.)
- **Receipt**: `getBill` joins `customers` + selects snapshot fields so the linked customer prints/shares.

No redundant customer tables. Snapshot fields on bills only because bill documents must preserve historical customer info.

---

## PART 4 — PROPOSED UX (cashier-simple)

```
CUSTOMER
[ 🔍 Search customer ]            ← one box matches Name OR Mobile

Results:
  Ramesh Patil   98XXXXXXXX   Pune
  Ramesh Shinde  97XXXXXXXX   Nashik        [Select]

  ── or ──  [ + New Customer ]
    Name *   Mobile   Address     [ Save & Select ]

Selected:  Ramesh Patil · 98XXXXXXXX   [Change]
```

Bill completion: `[ Cash ]  [ UPI ]  [ Khata ]`
- Khata → link `bills.customer_id` if a customer is attached; else the khata picker searches saved customers or accepts free-text.

After successful bill:
```
[ Print ]   [ Share ]   [ WhatsApp ]   [ SMS ]
```
- **Print** → existing `printBill`.
- **WhatsApp** → opens WhatsApp with the bill prefilled to the customer's number → cashier adjusts → Send. Disabled if no phone.
- **SMS** → opens the SMS app with the bill prefilled → cashier adjusts → Send. Disabled if no phone.
- **Share** → generates the bill PDF → system save/share dialog.

Khata screen: group outstanding by customer (id when linked, else name), show name+phone, list pending bills + total, Collect full/partial. Repeat customer consolidates under one entry regardless of name spelling.

---

## PART 5 — SHARING ARCHITECTURE (manual popup, no API)

**Principle**: the app never sends anything itself. Each share action opens the customer's own app with the bill prefilled; the cashier reviews/adjusts and taps Send. No WhatsApp/SMS API, no OTP, no provider, no auto-send.

### Feasibility on Electron/Windows

| Option | Feasible? | Note |
|---|---|---|
| WhatsApp `wa.me` click-to-chat | **Yes — recommended** | Already used. `wa.me/<phone>?text=<bill>` via `openExternal` → opens WhatsApp prefilled. Cashier sends. |
| SMS `sms:` URI | **Yes — recommended** | `sms:<phone>?body=<bill>` via `openExternal` → opens SMS app prefilled. Cashier sends. |
| Share bill PDF | **Yes — recommended** | `webContents.printToPDF()` on `buildReceiptHTML` → save/share dialog. |
| Native Windows share | Partial | Needs a native module — not worth it. |
| `navigator.share` | No | Unreliable/absent in Electron. |
| Hosted eBill link | No | Needs a backend — none exists. |
| Auto-send WhatsApp/SMS | No | Needs WhatsApp Business API / SMS gateway + credentials — **out of scope**. |

### Recommended build

1. **Single renderer**: reuse `buildReceiptHTML` for print + preview + PDF. Do **not** build a second bill renderer (the eBill's plain-text builder is a lesser duplicate).
2. **PDF**: `billing:billToPDF` IPC → hidden `BrowserWindow` renders `buildReceiptHTML` → `webContents.printToPDF()` → `dialog.showSaveDialog`. This is the shareable artifact.
3. **WhatsApp**: `wa.me/<customer phone>?text=<encoded bill summary>` via existing `openExternal`. (wa.me can't attach files — send the text summary, or attach the saved PDF manually in WhatsApp.)
4. **SMS**: `sms:<phone>?body=<encoded summary>` via `openExternal`.
5. **Share**: generate the PDF → save dialog / `shell.showItemInFolder` → cashier shares it however they like.
6. **Bill summary text**: build once (restaurant name, bill no, items, total, payment method) — reused by WhatsApp + SMS.
7. **Fix `getBill`** to join `customers` + select snapshot fields so the shared/printed bill shows the linked customer.

### Explicitly out of scope

- WhatsApp Business API / SMS gateway (auto-send) — needs a provider + credentials.
- Hosted eBill URL — needs a backend.
- `navigator.share` — unreliable in Electron.

---

## Verdict

Repeat-customer attach + customer_id persistence **already work**. The real gaps: Khata groups by free-text name (should use `customer_id`), partial collection mutates `grand_total`, the receipt never shows the linked customer, and there's no PDF/share artifact. Sharing = **manual popup via `wa.me`/`sms:`/`openExternal` + a PDF from `buildReceiptHTML`** — no API, cashier sends. Next step: implement the data-model fixes + the share/PDF IPC + the post-payment share buttons.
