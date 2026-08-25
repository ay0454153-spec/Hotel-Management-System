# 05 — User Workflows

**Confidence:** High (verified against TablesPOS.jsx, billing.js, orders.js, shifts.js, Khata.jsx, TopBar.jsx)

> Source: `src/screens/TablesPOS.jsx:546-1009`, `electron/ipc/billing.js:11-618`, `electron/ipc/orders.js:6-291`, `electron/ipc/shifts.js:44-176`, `src/screens/Khata.jsx:73-364`, `src/components/TopBar.jsx:122-165`

---

## 1. Order-to-Payment lifecycle (primary workflow)

This is the core daily workflow performed by cashiers.

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│  Select      │────▶│  Add items  │────▶│  Generate   │────▶│  Take       │────▶│  Table      │
│  table       │     │  to cart    │     │  bill       │     │  payment    │     │  freed      │
│  (available) │     │  (auto-     │     │  (stock     │     │  (cash/upi/ │     │  (available)│
│              │     │   order)    │     │   deduct)   │     │   card/khata│     │             │
└─────────────┘     └─────────────┘     └─────────────┘     └─────────────┘     └─────────────┘
                           │                     │
                           ▼                     ▼
                    ┌─────────────┐      ┌─────────────┐
                    │  Hold order │      │  Cancel bill│
                    │  (resume    │      │  (frees     │
                    │   later)    │      │   table)    │
                    └─────────────┘      └─────────────┘
```

### Step-by-step

#### Step 1: Select table
- Cashier opens Tables & POS
- Sees table grid grouped by floor
- Available tables: white background
- Clicks an available table → cart panel opens
> Source: `TablesPOS.jsx:1900`

#### Step 2: Add items to cart
- Cashier browses menu grid (filtered by category pills: Starters / Main Course / Liquor)
- Clicks item → adds to cart with quantity 1
- Cart shows: item name, qty, unit price, line total
- Adjust quantity with +/- buttons (confirm dialog on decrement to 0)
- **Auto-order creation:** On first item added, after 150ms debounce, system creates an order (`orders:create`) and sets table to 'occupied' (red)
- **Auto-sync:** Subsequent cart changes call `orders:replaceItems` (deletes all order_items, re-inserts from cart)
- If cart becomes empty, order is auto-cancelled
> Source: `TablesPOS.jsx:764-801, 546-592`, `electron/ipc/orders.js:6-74, 156-211`

#### Step 3: Apply discount (optional)
- Discount type: none / percent / fixed
- Percent: `subtotal × (discountValue / 100)`
- Fixed: `Math.min(discountValue, subtotal)` — capped to prevent negative
- Discount applied BEFORE GST calculation
> Source: `TablesPOS.jsx:630-632`

#### Step 4: Generate bill
- Cashier clicks "Generate Bill"
- System:
  1. Validates table_id and items exist
  2. Generates bill number: `{prefix}-{4-digit padded}` (e.g., BILL-0001)
  3. Creates or updates order to 'billed' status
  4. Replaces order_items with cart snapshot
  5. Calculates: food subtotal, liquor subtotal, food GST, liquor excise, discount, grand total
  6. **Deducts liquor counter stock:** `bottles = (qty × peg_size_ml) / bottle_size_ml` — deducts from counter_stock and current_stock, creates 'out' stock movement
  7. Creates bill record
  8. Sets table to 'billing' (yellow)
  9. If auto-print enabled → prints receipt
  10. Returns lowCounterWarning if counter stock is low
> Source: `TablesPOS.jsx:828-934`, `electron/ipc/billing.js:11-324`

#### Step 5: Take payment
- Payment modal appears with 4 options: cash / UPI / card / khata
- **Cash/UPI/Card:** Click → `billing:completePayment` → order='paid', bill.paid_at set, table='available'
- **Khata:** Enter customer name → `billing:completePayment` with paymentMethod='khata' → stored as 'cash' + khata_status='pending' + khata_customer_name recorded
- System cleans up stale billed orders on the table
- Table returns to 'available' (white) or next active order's status
> Source: `TablesPOS.jsx:936-1009, 2472-2484, 2585-2645`, `electron/ipc/billing.js:417-618`

### Alternative paths

#### Hold order
- At any point before billing, cashier can hold the order
- `orders:hold` → status='held'
- Table remains 'occupied'
- Can be resumed later from "Held Orders" modal
> Source: `TablesPOS.jsx:1027-1110`, `electron/ipc/orders.js:235-244, 275-291`

#### Cancel order
- Cashier cancels order → `orders:cancel` → status='cancelled', table='available' (if no other active orders)
> Source: `electron/ipc/orders.js:246-273`

#### Cancel bill
- After billing, bill can be cancelled → `billing:cancelBill` → order='cancelled', table freed
- **Does NOT reverse inventory deductions**
> Source: `electron/ipc/billing.js:1475-1541`

#### Reprint bill
- Any bill can be reprinted by ID → `billing:printBill`
> Source: `electron/ipc/billing.js:749-885`

---

## 2. Shift open/close workflow

### Open shift (start of day)
1. Manager/cashier clicks "Open Shift" in TopBar
2. Enters: shift name (default "Day Shift"), opening cash, notes
3. `shifts:open` creates shift record with opening_time = now
> Source: `electron/ipc/shifts.js:44-58`, `src/components/TopBar.jsx`

### Close shift (end of day)
1. Click "Close Shift" in TopBar
2. Modal shows:
   - Shift summary (start time, bill count)
   - Sales summary (total, food, liquor)
   - Payment breakdown by method
   - Cash reconciliation section
3. System computes: `expectedCash = opening_cash + cash_sales`
4. Cashier enters actual closing cash
5. System computes: `variance = actualCash - expectedCash`
6. Warning if shortfall > ₹100
7. On confirm:
   - `shifts:close` records closing_time, closing_cash, expected_closing_cash, cash_variance, shift_notes
   - **Auto-backup** created to `userData/backups/shifts/` (keeps last 90)
   - Backup does not fail shift close if it fails
> Source: `electron/ipc/shifts.js:60-111`, `src/components/TopBar.jsx:122-165`

---

## 3. Khata (credit) workflow

### Bill on Khata
1. During payment, select "Khata"
2. Enter customer name (free text — no customer master)
3. Complete payment → bill stored with khata_status='pending', payment_method='cash', khata_customer_name recorded
4. Table freed

### Collect Khata payment
1. Open Khata screen
2. View summary: total pending, pending count, by-customer breakdown
3. Filter by customer name (optional)
4. Click "Collect Payment" on a pending bill
5. Choose: full or partial collection
6. Select collection method: cash / UPI / card
7. Confirm:
   - **Full:** khata_status='collected', collected_at, collected_by, collection_method recorded
   - **Partial:** grand_total reduced by partial amount, khata_status remains 'pending'
8. Recently collected view shows last 10 collections
> Source: `src/screens/Khata.jsx:73-88, 318-364`, `electron/ipc/billing.js:1135-1306`

---

## 4. Inventory management workflow

### Add inventory item
1. Open Bar Stock or Kitchen Stock
2. Click "Add Item"
3. Enter: name, category, stock (store + counter for liquor), unit, min level, cost/unit
4. For liquor: bottle size, commission type (fixed/percent), commission value, barcode
5. Save

### Stock adjustment (in/out/adjustment)
1. Click "Adjust" on an item
2. Select movement type: in / out / adjustment
3. Enter quantity (and store/counter for adjustment)
4. Enter notes (e.g., supplier name, invoice no., reason)
5. Confirm → stock updated, stock_movement recorded with created_by

### Issue to counter (liquor only)
1. Click "Issue to Counter" on a liquor item
2. Enter quantity
3. System validates store_stock >= quantity
4. Confirms → store_stock decreases, counter_stock increases, current_stock unchanged, 'issue_to_counter' movement recorded

### Return to store (liquor only)
1. Click "Return to Store"
2. Enter quantity
3. System validates counter_stock >= quantity
4. Confirms → counter_stock decreases, store_stock increases, 'return_to_store' movement recorded
> Source: `src/screens/BarStock.jsx`, `src/screens/KitchenStock.jsx`, `electron/ipc/inventory.js:95-328`

---

## 5. Purchase workflow

### Create purchase
1. Open Purchases screen
2. Click "New Purchase"
3. Select supplier (or add new: name, phone, email, address, GSTIN)
4. Enter: invoice number, invoice date, due date
5. Add line items: select inventory item (or free text), qty, unit, rate, tax %, total
6. Enter notes
7. Set status: draft or confirmed
8. Save
- If status='confirmed': inventory stock increased, 'in' stock movement recorded

### Confirm draft purchase
1. Find draft purchase in list
2. Add TP (Transport Permit) number and date (required for liquor compliance)
3. Change status to 'confirmed'
4. Inventory stock increased, 'in' movement recorded

### Mark as paid
1. Change status to 'paid' (no payment amount/date tracked)
> Source: `src/screens/Purchases.jsx`, `electron/ipc/purchases.js:71-203`

---

## 6. Excise register workflow

### Daily register
1. Open Excise Register (owner/manager only)
2. Select date
3. View brand-wise: opening stock, purchased today, sold today, closing stock
4. View purchase details (invoice, TP, supplier) per brand
5. View sales breakdown by peg size
6. Export: PDF (to Downloads), CSV, or Print

### Monthly statement
1. Select month
2. View brand-wise monthly aggregation (Form FLR-4)
3. Export PDF or CSV
> Source: `src/screens/ExciseRegister.jsx`, `electron/ipc/excise.js:105-727`

---

## 7. Backup workflow

### Manual backup
1. Open Backup screen (owner only)
2. Click "Create Backup"
3. System creates backup in TWO locations:
   - `userData/backups/` (survives reinstall)
   - `Documents/SamindraBackups/` (survives uninstall)
4. Atomic write: copy to .tmp → validate SQLite integrity → rename
5. Rotation: keeps 15 local, 20 Documents backups
6. Metadata file created alongside (.db with version, type, created_at, size, schema_version, counts)

### Restore
1. Click "Restore from Backup"
2. File dialog opens (filter: .db files)
3. System validates backup integrity
4. Confirmation dialog shows backup date and size
5. System creates safety backup of current DB (`.before-restore-{timestamp}`)
6. Copies backup to main DB location
7. Reloads DB in memory
8. Sends 'database-restored' event → app restart required

### Export to folder
1. Click "Export to Folder"
2. File save dialog → choose location and filename
3. Direct file copy
> Source: `src/screens/Backup.jsx`, `electron/ipc/backup.js:7-188`

---

## 8. License activation workflow

### First launch (trial)
1. App checks license status on start (5s timeout)
2. No activation key → checks install_date
3. If within 2 days of install → status='trial', days remaining shown
4. User can "Continue Trial" or "Activate Software"

### Activation
1. User clicks "Activate Software"
2. Activation screen shows Machine ID with copy button
3. User contacts support (9307614309) with Machine ID
4. Support generates activation key (HMAC-SHA256 of machineId with app secret)
5. User enters key (format: XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX)
6. System validates → saves to DB + Windows Registry
7. App loads normally

### Expired trial
1. If trial period over and no key → status='expired'
2. App blocked at Activation screen
3. Must activate to proceed
> Source: `src/screens/Activation.jsx`, `electron/ipc/license.js:78-208`, `electron/utils/machineId.js`

---

## 9. Setup wizard workflow (first-run)

Runs when: no users exist OR `setup_complete` setting is false.

1. **Welcome** — "Get Started" button
2. **Restaurant Information** — name, address, phone, email, GSTIN
3. **Owner Account** — name, email, password (min 6), confirm password
4. **PIN Setup** — 4-digit PIN, confirm
5. **Tax Settings** — food GST % (default 5), liquor GST % (default 28), currency symbol (default ₹)
6. **Completion** — saves settings, creates owner, seeds 10 tables + 19 menu items, loads dashboard
> Source: `electron/ipc/auth.js` (isSetupComplete, setup), `src/screens/Login.jsx`

---

## 10. Reporting workflow

### End-of-Day review
1. Open Reports → "End of Day" tab
2. Select date (or navigate with arrows)
3. Review:
   - Summary cards: bills, food, liquor, grand total, discount
   - vs Yesterday: comparison with % change
   - Payment breakdown by method
   - Top 10 items today
   - Hourly breakdown (bar chart)
   - Table performance
   - Shift summary
4. Print (window.print) or Share as Text (copies summary to clipboard)

### Period analysis
1. Open Reports → "Sales" or "Analytics" tab
2. Set date range (start, end)
3. Review: KPIs (revenue, bills, avg bill, inventory value), daily revenue chart, payment methods pie, category revenue bar, top products
4. Export CSV (sales or inventory)
> Source: `src/screens/Reports.jsx:63-90, 142-393`

---

## Confidence

| Workflow | Confidence |
|---|---|
| Order-to-payment lifecycle | High |
| Shift open/close with auto-backup | High |
| Khata bill + collect (full/partial) | High |
| Inventory adjustment + transfers | High |
| Purchase create + confirm + TP | High |
| Excise daily/monthly + PDF | High |
| Backup dual-location + restore | High |
| License activation + trial | High |
| Setup wizard | High |
| EOD reporting | High |
