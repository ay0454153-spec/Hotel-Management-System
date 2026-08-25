# 12 — Khata (Customer Credit) Rules

**Confidence:** High (verified against `electron/ipc/billing.js:1111-1306`, `src/screens/Khata.jsx`)

> Source: `electron/ipc/billing.js:1111-1306`, `src/screens/Khata.jsx:73-364`, `database/schema.js:95-99`

---

## 1. Khata overview

Khata is the Indian business practice of maintaining a credit ledger for trusted regular customers. HotelBarDost implements Khata as a bill-level credit system:

- No customer master table
- Customers created implicitly by name at billing time
- Outstanding balance tracked per bill (not per customer account)
- Full and partial collection supported
- No credit limits, no due dates, no enforcement

---

## 2. Database fields

> Source: `database/schema.js:95-99`

```sql
-- On bills table:
khata_customer_name TEXT DEFAULT NULL,
khata_status TEXT DEFAULT NULL,         -- 'pending', 'collected', NULL
collected_at TEXT DEFAULT NULL,
collected_by INTEGER REFERENCES users(id) ON DELETE SET NULL DEFAULT NULL,
collection_method TEXT DEFAULT NULL     -- 'cash', 'upi', 'card'
```

---

## 3. Billing on Khata

> Source: `electron/ipc/billing.js:244-250`, `src/screens/TablesPOS.jsx:878-879`

### When payment_method='khata':
1. Actual `payment_method` stored as `'cash'` in database
2. `khata_status` set to `'pending'`
3. `khata_customer_name` stored from input (defaults to 'Customer' if empty)
4. Bill appears in Khata ledger as outstanding
5. Table is freed (same as any payment completion)

### Customer name entry
- Free text input at payment time
- No validation, no dropdown, no customer master
- Same name can be used across multiple bills (grouped in Khata view)

---

## 4. Outstanding balance calculation

> Source: `electron/ipc/billing.js:1216-1244`

### Total pending (all customers)
```sql
SELECT COUNT(*) as bill_count, COALESCE(SUM(grand_total), 0) as total_amount
FROM bills WHERE khata_status = 'pending'
```

### Per customer
```sql
SELECT COALESCE(khata_customer_name, 'Unknown') as customer,
  COUNT(*) as bill_count,
  SUM(grand_total) as total_amount,
  MIN(paid_at) as oldest_bill
FROM bills WHERE khata_status = 'pending'
GROUP BY khata_customer_name
```

---

## 5. Collection workflow

> Source: `src/screens/Khata.jsx:73-88, 318-364`, `electron/ipc/billing.js:1135-1210`

### Full collection
1. User clicks "Collect Payment" on a pending bill
2. Selects collection method: cash / UPI / card
3. Confirms full amount
4. System:
   - Sets `khata_status = 'collected'`
   - Records `collected_at` = current timestamp
   - Records `collected_by` = current user ID
   - Records `collection_method`

### Partial collection
> Source: `electron/ipc/billing.js:1139-1177`

1. User enters partial amount (less than grand_total)
2. Selects collection method
3. Confirms
4. System:
   - Reduces `grand_total = grand_total - partialAmount`
   - `khata_status` remains `'pending'`
   - Bill stays in outstanding list with reduced balance

### Full payment via partial (edge case)
```javascript
if (partialAmount !== null && partialAmount > 0) {
  const remainingAmount = bill.grand_total - partialAmount
  if (remainingAmount < 0.01) {
    // Treated as full payment
    khata_status = 'collected'
  } else {
    // Partial payment
    grand_total = remainingAmount
    khata_status = 'pending'
  }
}
```

---

## 6. Khata summary (dashboard data)

> Source: `electron/ipc/billing.js:1212-1306`

Returns:
- `totalPending` — sum of all pending bills' grand_total
- `pendingCount` — count of pending bills
- `byCustomer` — array of { customer, bill_count, total_amount, oldest_bill }
- `recentlyCollected` — last 10 collected bills with { bill_number, grand_total, collected_at, collected_by_name, table_number }

---

## 7. Per-table khata

> Source: `electron/ipc/billing.js:727-747`

```sql
SELECT COUNT(*) as pendingCount, COALESCE(SUM(grand_total), 0) as totalPending
FROM bills WHERE khata_status = 'pending' AND order_id IN (
  SELECT id FROM orders WHERE table_id = ?
)
```

Used to show pending khata for a specific table.

---

## 8. Khata UI

> Source: `src/screens/Khata.jsx`

### Summary view
- Total pending amount (card)
- Pending bill count (card)
- Customer-wise breakdown (cards with bill count + total + oldest bill)

### Filters
- Customer name search (case-insensitive)
- Toggle: pending vs recently collected

### Pending bills view
- Grouped by customer
- Shows: bill number, table, grand total, bill date, aging

### Recently collected view
- Last 10 collected bills
- Shows: bill number, table, amount, collected by, collected at, method

### Aging display
> Source: `src/screens/Khata.jsx:219-222`

- Calculated from `paid_at` (bill date)
- Display only — no enforcement, no alerts

---

## 9. What is NOT supported

| Feature | Status |
|---|---|
| Customer master / CRUD | NOT FOUND — implicit by name |
| Credit limits | NOT FOUND |
| Due dates | NOT FOUND — aging display only |
| Customer phone/email | NOT FOUND |
| Customer address | NOT FOUND |
| SMS/WhatsApp reminders | NOT FOUND |
| Statement generation per customer | NOT FOUND |
| Credit note / adjustment | NOT FOUND |
| Customer-wise reports | NOT FOUND (only summary) |
| Bulk collection | NOT FOUND (per-bill only) |

---

## 10. Khata on receipts

> Source: `electron/ipc/billing.js:1748-1778`

When a bill is paid via Khata:
- Customer name appears on receipt (instead of 'Walk-in')
- Payment method shows as 'CASH' (since khata is stored as cash internally)

---

## Confidence

| Rule | Confidence |
|---|---|
| Khata stored as cash + pending status | High |
| Implicit customer creation by name | High |
| Full collection sets collected status | High |
| Partial collection reduces grand_total | High |
| No credit limits / due dates | High |
| No customer master table | High |
| Per-table khata pending | High |
| Aging display only (no enforcement) | High |
