# 16 — Shifts & Cash Reconciliation

**Confidence:** High (verified against `electron/ipc/shifts.js`, `src/components/TopBar.jsx`)

> Source: `electron/ipc/shifts.js:1-176`, `src/components/TopBar.jsx:122-165`, `database/schema.js:211-222`

---

## 1. Shift model

> Source: `database/schema.js:211-222`

```sql
CREATE TABLE shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opened_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  shift_name TEXT DEFAULT 'Day Shift',
  opening_time TEXT DEFAULT (datetime('now','localtime')),
  closing_time TEXT DEFAULT NULL,
  opening_cash REAL DEFAULT 0,
  closing_cash REAL DEFAULT 0,
  expected_closing_cash REAL DEFAULT 0,
  cash_variance REAL DEFAULT 0,
  shift_notes TEXT DEFAULT '',
  notes TEXT DEFAULT ''
);
```

---

## 2. Operations

> Source: `electron/ipc/shifts.js:44-176`

| Operation | Handler | Purpose |
|---|---|---|
| Open shift | `shifts:open` | Create new shift with opening cash |
| Close shift | `shifts:close` | Close with reconciliation + auto-backup |
| Get current | `shifts:getCurrent` | Active shift (closing_time IS NULL) |
| Get history | `shifts:getHistory` | All closed shifts |
| Get by ID | `shifts:getById` | Single shift with details |
| Get stats | `shifts:getStats` | Bills, sales, payment breakdown for shift |

---

## 3. Open shift

> Source: `electron/ipc/shifts.js:44-58`

### Input
- `shift_name` (default: 'Day Shift')
- `opening_cash` (default: 0)
- `notes` (optional)
- `opened_by` (current user ID)

### Validation
- No open shift should exist (only one active at a time)
- If open shift exists → error returned

### Result
- New shift record created
- `opening_time` = current timestamp
- `closing_time` = NULL

---

## 4. Close shift

> Source: `electron/ipc/shifts.js:60-111`

### Input
- `id` (shift ID)
- `closing_cash` (actual cash counted)
- `shift_notes` (optional)
- `closed_by` (current user ID)

### Calculation
```javascript
const expectedCash = opening_cash + cashSalesDuringShift
const variance = closing_cash - expectedCash
```

Where `cashSalesDuringShift` = SUM(grand_total) WHERE payment_method='cash' AND paid_at BETWEEN opening_time AND now.

### Updates
- `closing_time` = current timestamp
- `closing_cash` = entered value
- `expected_closing_cash` = calculated
- `cash_variance` = calculated
- `shift_notes` = entered notes
- `closed_by` = current user

### Auto-backup on close
> Source: `electron/ipc/shifts.js:73-105`

```javascript
// After closing shift, create backup
try {
  const backupResult = await createBackup(db, 'shift-close')
  // Keep last 90 shift backups
  await cleanupOldBackups(90)
} catch (e) {
  console.error('Shift close backup failed:', e)
  // Does NOT fail the shift close
}
```

**Key points:**
- Backup created to `userData/backups/shifts/` directory
- Keeps last 90 shift backups (rotation)
- Backup failure does NOT fail the shift close
- Backup type labeled 'shift-close'

---

## 5. Shift stats

> Source: `electron/ipc/shifts.js:128-176`

Returns for the shift period (opening_time to closing_time):

| Stat | Calculation |
|---|---|
| Total bills | COUNT(*) WHERE paid_at in shift |
| Total sales | SUM(grand_total) |
| Food sales | SUM(food_subtotal) |
| Liquor sales | SUM(liquor_subtotal) |
| Cash sales | SUM(grand_total) WHERE payment_method='cash' |
| UPI sales | SUM(grand_total) WHERE payment_method='upi' |
| Card sales | SUM(grand_total) WHERE payment_method='card' |
| Khata sales | SUM(grand_total) WHERE khata_status IS NOT NULL |
| Discount | SUM(discount_amount) |
| GST collected | SUM(gst_amount + liquor_excise_amount) |

---

## 6. UI — TopBar shift management

> Source: `src/components/TopBar.jsx:122-165`

### When no shift is open
- "Open Shift" button visible
- Click → modal with shift name, opening cash, notes
- On confirm → `shifts:open`

### When shift is open
- Shift indicator: "Shift: {name}" with duration
- "Close Shift" button visible
- Click → close shift modal

### Close shift modal
- Shows shift summary (start time, bill count)
- Shows sales summary (total, food, liquor)
- Shows payment breakdown by method
- Cash reconciliation section:
  - Opening cash (display)
  - Cash sales (display)
  - Expected cash (display, calculated)
  - Actual cash (input)
  - Variance (display, calculated)
- Warning if shortfall > ₹100
- Notes input
- Confirm button

### Large shortfall warning
> Source: `src/components/TopBar.jsx:161-165`

```javascript
{variance < -100 && (
  <div className="text-red-600 text-sm">
    ⚠️ Cash shortfall of ₹{Math.abs(variance).toFixed(2)}
  </div>
)}
```

---

## 7. End-of-day integration

> Source: `electron/ipc/reports.js:480-494`

EOD report includes shift summary if a shift was open/closed on the date:
- Opening time, closing time
- Opening cash, closing cash, expected, variance
- Bills count, sales total

---

## 8. What is NOT supported

| Feature | Status |
|---|---|
| Manager approval for shift close | NOT FOUND |
| Multiple concurrent shifts | NOT FOUND (one at a time) |
| Shift handover (cashier-to-cashier) | NOT FOUND |
| Float carry-over to next shift | NOT FOUND |
| Shift-wise user assignment | NOT FOUND |
| Shift reports export (CSV/PDF) | NOT FOUND |
| Drawer count (denomination-wise) | NOT FOUND |
| Tip tracking | NOT FOUND |
| Expense recording during shift | NOT FOUND |

---

## Confidence

| Rule | Confidence |
|---|---|
| Open/close with cash reconciliation | High |
| Expected = opening + cash sales | High |
| Variance = actual - expected | High |
| Auto-backup on close (90 retention) | High |
| Large shortfall warning (>₹100) | High |
| One shift at a time | High |
| No manager approval | High |
