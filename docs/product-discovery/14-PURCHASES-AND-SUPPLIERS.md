# 14 — Purchases & Suppliers

**Confidence:** High (verified against `electron/ipc/purchases.js`, `src/screens/Purchases.jsx`, `database/schema.js:172-209`)

> Source: `electron/ipc/purchases.js:7-203`, `src/screens/Purchases.jsx`, `database/schema.js:172-209`

---

## 1. Suppliers

### Schema
> Source: `database/schema.js:172-180`

```sql
CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  gstin TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

### Operations

| Operation | Handler | Status |
|---|---|---|
| List suppliers | `purchases:getSuppliers` | VERIFIED |
| Add supplier | `purchases:addSupplier` | VERIFIED |
| Update supplier | — | NOT FOUND |
| Delete supplier | — | NOT FOUND |

> **Note:** Suppliers can only be added, not modified or deleted via the API. This is a gap — incorrect supplier details cannot be corrected without direct database access.

---

## 2. Purchases

### Schema
> Source: `database/schema.js:182-197`

```sql
CREATE TABLE purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  invoice_number TEXT DEFAULT '',
  tp_number TEXT DEFAULT '',               -- Transport Permit
  tp_date TEXT DEFAULT '',
  invoice_date TEXT DEFAULT (date('now','localtime')),
  due_date TEXT DEFAULT '',
  subtotal REAL DEFAULT 0,
  tax_amount REAL DEFAULT 0,
  total_amount REAL DEFAULT 0,
  status TEXT DEFAULT 'draft'
    CHECK(status IN ('draft','confirmed','paid')),
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
```

### Purchase items schema
> Source: `database/schema.js:199-209`

```sql
CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  inventory_item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  unit TEXT DEFAULT 'units',
  rate REAL NOT NULL DEFAULT 0,
  tax_percent REAL DEFAULT 0,
  total_amount REAL DEFAULT 0
);
```

---

## 3. Purchase operations

> Source: `electron/ipc/purchases.js:71-203`

| Operation | Handler | Notes |
|---|---|---|
| List purchases | `purchases:getAll` | Joins suppliers, ordered by created_at DESC |
| Get by ID | `purchases:getById` | Returns purchase + all line items |
| Create | `purchases:create` | Auto stock-in if status='confirmed' |
| Update status | `purchases:updateStatus` | draft→confirmed→paid; stock-in on draft→confirmed |
| Update TP | `purchases:updateTp` | Update tp_number and tp_date |
| Delete | `purchases:delete` | Cascade deletes purchase_items |

---

## 4. Purchase creation

> Source: `electron/ipc/purchases.js:71-138`

### Input data
- `supplier_id` (nullable)
- `invoice_number`
- `tp_number`, `tp_date` (for liquor compliance)
- `invoice_date` (defaults to today)
- `due_date`
- `items[]` — array of { inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount }
- `notes`
- `status` — 'draft' or 'confirmed'
- `created_by`

### Calculated fields
```javascript
const subtotal = items.reduce((s, i) => s + (i.total_amount || 0), 0)
const tax_amount = items.reduce((s, i) => s + (i.quantity * i.rate * (i.tax_percent || 0) / 100), 0)
const total = subtotal  // Note: tax_amount calculated but not added to total
```

> **Note:** `total_amount` is set to `subtotal`, not `subtotal + tax_amount`. The `tax_amount` is calculated and stored but not included in the total. This appears to be a bug or intentional simplification.

### Stock-in on creation (if status='confirmed')
```javascript
if (status === 'confirmed') {
  for (const item of items) {
    if (item.inventory_item_id) {
      UPDATE inventory_items SET current_stock = current_stock + ? WHERE id = ?
      INSERT INTO stock_movements (..., 'in', quantity, 'purchase', purchaseId, ...)
    }
  }
}
```

**Key points:**
- Stock only updated when status = 'confirmed'
- Only updates if `inventory_item_id` is linked
- Adds to `current_stock` (not specifically store_stock)
- Creates 'in' stock movement with `reference_type='purchase'`

---

## 5. Status flow

> Source: `electron/ipc/purchases.js:140-179`

```
draft ──(confirm)──▶ confirmed ──(mark paid)──▶ paid
```

### draft → confirmed
- Validates: if TP number empty and items are liquor, may require TP (UI behavior)
- On transition: stock-in for all linked items
- Creates 'in' stock movements

### confirmed → paid
- No stock changes
- No payment amount/date recorded
- Simply marks status

### Status semantics
| Status | Meaning | Stock impact |
|---|---|---|
| `draft` | Created but not yet received/confirmed | None |
| `confirmed` | Goods received, stock updated | Stock-in |
| `paid` | Payment made to supplier | None (status only) |

---

## 6. TP (Transport Permit) tracking

> Source: `database/schema.js:186-187`, `electron/ipc/purchases.js:192-203`

### Fields
- `tp_number` — Transport Permit number
- `tp_date` — Transport Permit date

### Update handler
```javascript
ipcMain.handle('purchases:updateTp', (_, id, tpNumber, tpDate) => {
  UPDATE purchases SET tp_number = ?, tp_date = ? WHERE id = ?
})
```

### Relevance
TP is required for legal liquor procurement in most Indian states. Tracking it:
- Enables excise compliance reporting (appears in FLR 1/A daily register)
- Provides audit trail for liquor purchases
- Matches purchases to permits

---

## 7. Purchase → Inventory flow

```
Create purchase (status='draft')
  → No stock change

Confirm purchase (draft → confirmed)
  → For each item with inventory_item_id:
    → inventory_items.current_stock += quantity
    → stock_movements: type='in', reference_type='purchase', reference_id=purchaseId

Mark paid (confirmed → paid)
  → No stock change
```

**Important:** Stock is added to `current_stock` only, not specifically to `store_stock`. This means confirmed purchases increase the total stock but the store/counter split is not updated — the new stock effectively goes to "store" by convention but the `store_stock` field is not incremented. This may be a simplification or bug.

---

## 8. Purchase UI

> Source: `src/screens/Purchases.jsx`

### List view
- Table: Invoice No, TP No, Supplier, Date, Total, Status
- Status badges: draft (gray), confirmed (blue), paid (green)
- Click row → view modal

### View modal
- Full purchase details with line items
- Shows: supplier info, invoice details, TP details, items, totals, notes

### Create modal
- Supplier dropdown (or add new)
- Invoice fields
- Line items: inventory link, qty, unit, rate, tax %, total
- Notes
- Status selector

---

## 9. What is NOT supported

| Feature | Status |
|---|---|
| Supplier update | NOT FOUND |
| Supplier delete | NOT FOUND |
| Supplier balances / accounts payable | NOT FOUND |
| Purchase returns | NOT FOUND |
| Payment tracking (amount/date) | NOT FOUND (status only) |
| Goods receipt note (GRN) | NOT FOUND |
| Purchase order (pre-invoice) | NOT FOUND |
| Supplier-wise reports | NOT FOUND |
| Purchase analytics/trends | NOT FOUND |
| Auto-reorder based on min stock | NOT FOUND |
| Multi-currency | NOT FOUND |

---

## 10. Known issues

1. **`total_amount` = `subtotal`** (tax_amount not added) — `purchases.js:82-84`
2. **Stock-in updates `current_stock` only** — does not update `store_stock` specifically
3. **No supplier update/delete** — incorrect supplier details cannot be corrected via UI
4. **No payment tracking** — 'paid' status has no payment amount or date

---

## Confidence

| Rule | Confidence |
|---|---|
| Supplier add + list only | High |
| Purchase create with status draft/confirmed | High |
| Auto stock-in on draft→confirmed | High |
| TP tracking | High |
| total_amount = subtotal (tax not added) | High |
| Stock-in updates current_stock only | High |
| No supplier update/delete | High |
| No payment tracking | High |
