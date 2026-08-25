# 13 — Inventory & Stock Rules

**Confidence:** High (verified against `electron/ipc/inventory.js`, `electron/ipc/bar.js`, `src/screens/BarStock.jsx`, `src/screens/KitchenStock.jsx`, `electron/utils/pricing.js`)

> Source: `electron/ipc/inventory.js:1-346`, `electron/ipc/bar.js:144-213`, `electron/utils/pricing.js:4-23`, `src/screens/BarStock.jsx`, `src/screens/KitchenStock.jsx`, `database/schema.js:141-170`

---

## 1. Inventory item model

> Source: `database/schema.js:141-158`

| Field | Type | Purpose |
|---|---|---|
| `name` | TEXT NOT NULL | Item/brand name |
| `category` | TEXT (free-text) | Category (Whisky, Rum, Vodka, Vegetables, etc.) |
| `current_stock` | REAL | Total = store_stock + counter_stock |
| `store_stock` | REAL | Main storage |
| `counter_stock` | REAL | Working stock at bar counter |
| `unit` | TEXT | Bottles, Kg, Liters, Pieces, etc. |
| `min_stock_level` | REAL | Low-stock threshold |
| `cost_per_unit` | REAL | Cost price |
| `is_liquor` | INTEGER (0/1) | Liquor flag |
| `bottle_size_ml` | INTEGER (default 750) | Bottle size for liquor |
| `commission_type` | TEXT ('fixed'/'percent') | Commission model |
| `commission_value` | REAL | Commission amount/percentage |
| `barcode` | TEXT | Barcode/UPC |

### Stock relationship
```
current_stock = store_stock + counter_stock
```
> Source: `electron/ipc/inventory.js:37, 66`

---

## 2. Stock movement types

> Source: `database/schema.js:163`, `electron/ipc/inventory.js:95-328`

| Type | Effect | When used |
|---|---|---|
| `in` | current_stock += qty, store_stock += qty | Purchase confirmation, manual stock-in |
| `out` | Deducts from counter_stock first, then store_stock | Manual stock-out, bill generation (liquor), bar order served |
| `adjustment` | Sets absolute store_stock and counter_stock | Stock count correction |
| `issue_to_counter` | store_stock -= qty, counter_stock += qty | Transfer store → counter (liquor only) |
| `return_to_store` | counter_stock -= qty, store_stock += qty | Transfer counter → store (liquor only) |

### 'out' deduction logic
> Source: `electron/ipc/inventory.js:116-142`

```javascript
const fromCounter = Math.min(item.counter_stock, quantity)
const fromStore = Math.max(0, quantity - fromCounter)
// Deducts counter first, then store
current_stock = MAX(0, current_stock - quantity)
counter_stock = MAX(0, counter_stock - fromCounter)
store_stock = MAX(0, store_stock - fromStore)
```

### Transfer validation
- `issue_to_counter`: validates `store_stock >= quantity`
- `return_to_store`: validates `counter_stock >= quantity`
- Both use transactions (BEGIN/COMMIT/ROLLBACK)
- Both create stock_movements with `reference_type='manual'`

---

## 3. Liquor bottle-to-peg conversion

> Source: `electron/ipc/bar.js:162-213`, `electron/ipc/billing.js:183-242`

### Formula
```
bottles_to_deduct = (quantity × peg_size_ml) / bottle_size_ml
```

### Examples
| Pegs | Peg size | Bottle size | Bottles deducted |
|---|---|---|---|
| 1 | 90ml | 750ml | 0.12 |
| 2 | 60ml | 750ml | 0.16 |
| 1 | 180ml | 750ml | 0.24 |
| 1 | 750ml | 750ml | 1.00 |

### When deduction happens
- **At bill generation** (`billing.js:183-242`) — deducts from counter_stock and current_stock
- **At bar order 'served'** (`bar.js:144-213`) — deducts from counter_stock and current_stock
- **NOT at order creation** — inventory committed at billing time

### Low counter warning
- Bill generation returns `lowCounterWarning` if counter stock is low
- Does **NOT block** billing — warns only

---

## 4. Liquor pricing (peg price calculation)

> Source: `electron/utils/pricing.js:4-23`

### Formula
```javascript
function calculateSellingPrice(costPerUnit, bottleSize, pegSizeMl, commissionType, commissionValue) {
  const costPerMl = costPerUnit / bottleSize
  const pegCost = costPerMl * pegSizeMl
  let sellingPrice
  if (commissionType === 'percent') {
    sellingPrice = pegCost * (1 + commissionValue / 100)
  } else {
    // fixed commission is per bottle, scale to peg
    const commissionPerMl = commissionValue / bottleSize
    const pegCommission = commissionPerMl * pegSizeMl
    sellingPrice = pegCost + pegCommission
  }
  return Math.round(sellingPrice)
}
```

### Percent commission
```
selling_price = (cost_per_unit / bottle_size_ml × peg_size_ml) × (1 + commission_value / 100)
```

### Fixed commission
```
selling_price = (cost_per_unit / bottle_size_ml × peg_size_ml) + (commission_value / bottle_size_ml × peg_size_ml)
```

### Example
- Cost: ₹750 per 750ml bottle
- Peg: 90ml
- Commission: 20% (percent)
- Cost per ml: ₹1.00
- Peg cost: ₹90.00
- Selling price: ₹90 × 1.20 = ₹108 → rounded to ₹108

### UI preview
> Source: `src/screens/BarStock.jsx:396-418`

Bar Stock screen shows live price preview for peg sizes: 30ml, 60ml, 90ml, 180ml — updates when cost, bottle size, or commission changes.

---

## 5. Standard peg sizes

> Source: `src/screens/MenuItems.jsx:407-420`, `src/screens/BarStock.jsx:399-416`

UI options: 60, 90, 180, 275, 330, 375, 500, 650, 750, 1000, 2000 ml (custom allowed)

Preview sizes: 30, 60, 90, 180 ml

Bottle size options: 60, 90, 180, 275, 330, 375, 500, 650, 750, 1000, 2000 ml

---

## 6. Stock valuation

> Source: `src/screens/BarStock.jsx:180-181`, `electron/ipc/reports.js:271-286`

```
total_value = SUM(current_stock × cost_per_unit)
```

Displayed as "Estimated Value" (Bar Stock) or "Stock Value" (Kitchen Stock) and in Reports inventory value.

---

## 7. Low-stock alerts

> Source: `electron/ipc/inventory.js:186-193, 330-346`

### Backend thresholds
- Low stock: `current_stock <= min_stock_level`
- Counter low stock: `is_liquor=1 AND counter_stock <= min_stock_level`

### UI health badges
> Source: `src/screens/BarStock.jsx:14-20`

| Badge | Condition |
|---|---|
| Out of Stock | current_stock <= 0 |
| Critical | current_stock <= min_stock_level |
| Low Stock | current_stock <= min_stock_level × 1.5 |
| In Stock | above thresholds |

### Dashboard integration
- Low stock count (total, bar, kitchen) shown on dashboard
- Low stock items list (5 items, sorted by ratio)

---

## 8. Bar Stock vs Kitchen Stock

| Feature | Bar Stock | Kitchen Stock |
|---|---|---|
| `is_liquor` | 1 | 0 |
| Store/counter split | Yes | No |
| Bottle size | Yes | No |
| Commission | Yes | No |
| Peg sizes | Yes | No |
| Units | Bottles (default) | Kg, Liters, Pieces (default Kg) |
| Auto consumption tracking | Yes (on billing) | No (manual adjustment) |
| Transfers | issue_to_counter / return_to_store | Not applicable |
| Categories | Whisky, Rum, Vodka, Gin, Beer, Wine | Vegetables, Meat, Dairy, etc. |

---

## 9. Movement history

> Source: `electron/ipc/inventory.js:167-184`

```sql
SELECT sm.*, u.name as created_by_name
FROM stock_movements sm
LEFT JOIN users u ON sm.created_by = u.id
WHERE inventory_item_id = ?
ORDER BY created_at DESC
LIMIT ?
```

- Shows all movements for an item
- Includes user who created the movement
- Default limit: 50

---

## 10. Auto-refresh

> Source: `src/screens/BarStock.jsx:68`

Bar Stock screen auto-refreshes every 15 seconds.

---

## 11. What is NOT supported

| Feature | Status |
|---|---|
| Breakage/wastage tracking | NOT FOUND (manual 'out' adjustment only) |
| Complimentary consumption tracking | NOT FOUND (manual 'out' adjustment only) |
| Recipe/ingredient-level tracking | NOT FOUND |
| Kitchen consumption automation | NOT FOUND (not linked to KOT/orders) |
| Multi-location (beyond store/counter) | NOT FOUND |
| Formal reconciliation process | NOT FOUND |
| Expiry date tracking | NOT FOUND |
| Batch/lot tracking | NOT FOUND |
| Supplier-wise stock valuation | NOT FOUND |
| Min order quantity | NOT FOUND |
| Auto-reorder | NOT FOUND |

---

## Confidence

| Rule | Confidence |
|---|---|
| current_stock = store + counter | High |
| Bottle-to-peg formula | High |
| Deduct from counter first | High |
| Pricing formula (fixed + percent) | High |
| Low-stock thresholds | High |
| Health badges | High |
| Bar vs Kitchen differences | High |
| No kitchen consumption automation | High |
