# 09 — Billing & Payment Rules

**Confidence:** High (verified against `electron/ipc/billing.js`, `src/screens/TablesPOS.jsx`, `database/schema.js`)

> Source: `electron/ipc/billing.js:11-1541`, `src/screens/TablesPOS.jsx:614-1009`, `database/schema.js:78-99`

---

## 1. Bill generation rules

### Bill number generation
> Source: `electron/ipc/billing.js:32-55`

- Format: `{prefix}-{4-digit zero-padded}` (e.g., `BILL-0001`)
- Prefix from settings key `bill_prefix` (default: `BILL`)
- Starting number from settings key `bill_starting_number` (default: `1`)
- Algorithm: fetch last bill_number from bills table → parse numeric suffix → increment by 1
- Stored in `bills.bill_number` (UNIQUE constraint)

### Bill creation prerequisites
> Source: `electron/ipc/billing.js:11-324`

1. `table_id` must exist
2. `items` array must be non-empty
3. If `order_id` provided:
   - Must exist and be status 'open' or 'held'
   - If already 'billed' → error returned
4. If no valid order_id:
   - Find existing open order for table
   - If none → create new order with status='open'
5. All order_items replaced with current cart snapshot
6. Order status set to 'billed'

### Bill record fields (all stored)
> Source: `database/schema.js:78-99`

| Field | Type | Source |
|---|---|---|
| `subtotal` | REAL | Sum of all item prices |
| `food_subtotal` | REAL | Sum of food item prices |
| `liquor_subtotal` | REAL | Sum of liquor item prices |
| `gst_percent` | REAL | General GST rate |
| `gst_amount` | REAL | General GST amount |
| `food_gst_percent` | REAL | Food GST rate (default 5) |
| `food_gst_amount` | REAL | Food GST amount |
| `liquor_excise_percent` | REAL | Liquor excise rate (default 0, settings default 28) |
| `liquor_excise_amount` | REAL | Liquor excise amount |
| `discount_type` | TEXT | 'none', 'percent', 'fixed' |
| `discount_value` | REAL | Input discount value |
| `discount_amount` | REAL | Calculated discount amount |
| `grand_total` | REAL | Final amount |
| `payment_method` | TEXT | 'cash', 'upi', 'card' (khata stored as 'cash') |
| `paid_at` | TEXT | Payment timestamp (NULL until paid) |
| `created_by` | INTEGER | User who generated bill |
| `khata_customer_name` | TEXT | Customer name (if khata) |
| `khata_status` | TEXT | 'pending', 'collected', NULL |
| `collected_at` | TEXT | Collection timestamp |
| `collected_by` | INTEGER | User who collected |
| `collection_method` | TEXT | 'cash', 'upi', 'card' |

---

## 2. Calculation formulas

### Subtotal calculation
> Source: `src/screens/TablesPOS.jsx:627-628`

```javascript
const foodSubtotal = foodItems.reduce((sum, i) => sum + (i.unit_price * i.quantity), 0)
const liquorSubtotal = liquorItems.reduce((sum, i) => sum + (i.unit_price * i.quantity), 0)
const subtotal = foodSubtotal + liquorSubtotal
```

### Discount calculation
> Source: `src/screens/TablesPOS.jsx:630-632`

```javascript
const discountAmount = discountType === 'percent'
  ? subtotal * (parseFloat(discountValue) || 0) / 100
  : discountType === 'fixed' ? Math.min(parseFloat(discountValue) || 0, subtotal) : 0
```

| Type | Formula | Constraint |
|---|---|---|
| `none` | 0 | — |
| `percent` | `subtotal × (discountValue / 100)` | — |
| `fixed` | `Math.min(discountValue, subtotal)` | Capped at subtotal (no negative) |

### Tax calculation (tax-exclusive)
> Source: `src/screens/TablesPOS.jsx:630-635`

```javascript
const taxableAmount = subtotal - discountAmount
const gstAmount = taxableAmount * gstRate / 100
const grandTotal = taxableAmount + gstAmount
```

### Food GST and liquor excise (separate)
> Source: `src/screens/TablesPOS.jsx:866-873`

```javascript
food_gst_amount: foodSubtotal * foodGst / 100,
liquor_excise_amount: liquorSubtotal * liquorGst / 100,
```

**Important:** Food GST is calculated on food subtotal only. Liquor excise is calculated on liquor subtotal only. Discount is applied to the combined subtotal before tax.

### Grand total
```
grand_total = (food_subtotal + liquor_subtotal - discount_amount) + food_gst_amount + liquor_excise_amount
```

---

## 3. Liquor stock deduction on billing

> Source: `electron/ipc/billing.js:183-242`

For each liquor item with `inventory_item_id` and `peg_size_ml`:

```javascript
const bottlesToDeduct = (quantity * peg_size_ml) / bottle_size_ml
// Deduct from counter_stock and current_stock
UPDATE inventory_items
  SET counter_stock = MAX(0, counter_stock - bottlesToDeduct),
      current_stock = MAX(0, current_stock - bottlesToDeduct)
  WHERE id = ?
// Record stock movement
INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reference_id)
VALUES (?, 'out', ?, 'bill', billId)
```

**Key rules:**
- Deducts from **counter_stock** (not store_stock)
- Returns `lowCounterWarning` if counter stock is low (does NOT block billing)
- Stock movement recorded with `reference_type='bill'`
- Deduction happens at **bill generation time**, not at order creation or payment

---

## 4. Payment methods

> Source: `src/screens/TablesPOS.jsx:2472-2484`, `electron/ipc/billing.js:245-247`

| Method | Stored as | Behavior |
|---|---|---|
| **cash** | `payment_method='cash'` | Standard payment |
| **upi** | `payment_method='upi'` | Standard payment |
| **card** | `payment_method='card'` | Standard payment |
| **khata** | `payment_method='cash'` + `khata_status='pending'` | Credit account — see Khata rules |

**NOT FOUND:** Split payment (multiple methods per bill), refunds.

---

## 5. Payment completion rules

> Source: `electron/ipc/billing.js:417-618`

### completePayment handler
1. Updates order status to 'paid'
2. Sets `bill.paid_at` = current timestamp
3. For khata: sets `khata_status='pending'`, stores `khata_customer_name`
4. Cleans up stale billed orders on the table (cancels other billed orders for same table)
5. Updates table status:
   - If other active orders exist → set to that order's projected status
   - Otherwise → 'available'
6. Transactional with rollback on failure

### Table status transitions
| Before | Action | After |
|---|---|---|
| available | Order created | occupied |
| occupied | Bill generated | billing |
| billing | Payment completed | available (or next active order status) |
| any | Force reset | available (cancels all active orders) |
| any | Order cancelled | available (if no other active orders) |

---

## 6. Bill cancellation

> Source: `electron/ipc/billing.js:1475-1541`

### cancelBill handler
1. Marks order status as 'cancelled'
2. Updates table status based on remaining active orders
3. **Does NOT reverse inventory deductions** — liquor stock already deducted at bill generation is NOT restored
4. **Does NOT create refund records**
5. Does NOT delete the bill record (preserves audit trail)

---

## 7. Khata (credit) billing rules

> Source: `electron/ipc/billing.js:244-250`, `src/screens/TablesPOS.jsx:878-879`

### When payment_method='khata':
1. Actual `payment_method` stored as 'cash' in database
2. `khata_status` set to 'pending'
3. `khata_customer_name` stored from input (or 'Customer' if empty)
4. Bill appears in Khata ledger as outstanding

### Collection rules
> Source: `electron/ipc/billing.js:1135-1210`

| Scenario | Logic |
|---|---|
| Full payment | `khata_status='collected'`, records `collected_at`, `collected_by`, `collection_method` |
| Partial payment (partialAmount > 0 and < grand_total) | `grand_total = grand_total - partialAmount`, `khata_status` remains 'pending' |
| Partial payment (partialAmount >= grand_total - 0.01) | Treated as full payment → `khata_status='collected'` |

**NOT FOUND:** Credit limits, due dates, customer master table, aging enforcement.

---

## 8. Receipt printing rules

> Source: `electron/ipc/billing.js:1606-1808`, `electron/ipc/billing.js:327-415`

### When printing happens
- **Auto-print:** If `thermal_auto_print` setting enabled → prints on bill generation
- **Manual reprint:** Any bill can be reprinted via `billing:printBill`
- **Test print:** `billing:testPrint` (handler exists, not exposed in preload)

### Print process
1. Create hidden BrowserWindow
2. Load receipt HTML as data URL
3. Configure print options:
   - Silent (no dialog)
   - Paper size: 58mm or 80mm (from settings)
   - Margins
   - Copies: 1 or 2 (from settings)
4. Call `webContents.print()`
5. 15-second timeout
6. Close print window
7. Restore focus to main window

### Receipt content
- **Header:** Restaurant name (uppercase), address, phone, GSTIN, license number, logo emoji
- **Bill info:** Bill number, customer name (or 'Walk-in'), table number (or 'Takeaway'), date/time, cashier name (formatted "First L.")
- **Items table:** Item name, Qty, Rate, Amount
- **Totals:** Food subtotal, Liquor subtotal (if both), combined subtotal, Food GST (%), Liquor Excise (%), Discount (if any), Grand total (bold), Payment method (uppercase)
- **Footer:** Custom footer text from settings (default: "You made our day! Hope we made yours too. Visit again!")

### Error handling
- No printer selected
- Printer not found
- Printer offline
- Paper jam/empty
- Print timeout (15s)
- Print cancelled

---

## 9. Service charge

> Source: Settings keys `service_charge_enabled`, `service_charge_percent` (default 10)

- Configurable enable/disable
- Configurable percentage (default 10%)
- **INFERRED:** Applied after GST (exact integration not fully traced in billing.js — may be UI-side calculation)

---

## 10. Order status state machine

```
                    ┌──────────┐
                    │  (no     │
                    │  order)  │
                    └────┬─────┘
                         │ create
                         ▼
                    ┌──────────┐
        ┌───────────│   open   │───────────┐
        │           └────┬─────┘           │
        │ hold           │ generate        │ cancel
        ▼                │ bill            ▼
   ┌──────────┐          ▼           ┌──────────┐
   │   held   │     ┌──────────┐     │ cancelled│
   └────┬─────┘     │  billed  │     └──────────┘
        │ resume    └────┬─────┘
        │                │ complete payment
        └──────────▶     │
                         ▼
                    ┌──────────┐
                    │   paid   │
                    └──────────┘
```

> Source: `database/schema.js:59` — `CHECK(status IN ('open','held','billed','paid','cancelled'))`

---

## Confidence

| Rule | Confidence |
|---|---|
| Bill number format PREFIX-#### | High |
| Tax-exclusive pricing | High |
| Food GST on food subtotal, liquor excise on liquor subtotal | High |
| Discount applied before tax, capped at subtotal for fixed | High |
| Liquor stock deducted at bill generation (not order/payment) | High |
| Khata stored as cash + pending status | High |
| Partial khata collection reduces grand_total | High |
| Cancel bill does NOT reverse stock | High |
| No split payment, no refunds | High |
| Service charge integration | Medium (settings exist, exact billing.js integration not fully traced) |
