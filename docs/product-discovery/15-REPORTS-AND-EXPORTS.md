# 15 — Reports & Exports

**Confidence:** High (verified against `electron/ipc/reports.js`, `src/screens/Reports.jsx`, `src/screens/Dashboard.jsx`)

> Source: `electron/ipc/reports.js:1-510`, `src/screens/Reports.jsx:1-397`, `src/screens/Dashboard.jsx:49-258`

---

## 1. Dashboard analytics

> Source: `electron/ipc/reports.js:6-164`, `src/screens/Dashboard.jsx:49-258`

### KPI cards (5)

| KPI | Source query | Clickable to |
|---|---|---|
| Today's Sales | `SELECT COALESCE(SUM(grand_total),0) FROM bills WHERE date(paid_at)=date('now','localtime')` | Reports → Sales |
| Today's Orders | `SELECT COUNT(*) FROM orders WHERE date(created_at)=date('now','localtime')` | Tables & POS |
| Active Tables | `SELECT COUNT(*) FROM tables WHERE status IN ('occupied','billing')` | Tables & POS |
| Low Stock | `SELECT COUNT(*) FROM inventory_items WHERE current_stock <= min_stock_level` | Bar Stock |
| Khata Pending | `SELECT COALESCE(SUM(grand_total),0) FROM bills WHERE khata_status='pending'` | Khata |

### Charts

| Chart | Type | Data | Source |
|---|---|---|---|
| Weekly Revenue | Area (amber gradient) | Last 7 days, daily grand_total | `reports.js:30-46` |
| Top Items | Bar (top 5) | Last 30 days, by revenue | `reports.js:87-100` |

### Lists

| List | Items | Source |
|---|---|---|
| Low Stock Alerts | 5 items, sorted by stock ratio | `reports.js:103-113` |
| Recent Transactions | 5 bills, with table and amount | `reports.js:116-127` |

### Auto-refresh
- Every 30 seconds (`Dashboard.jsx:62`)
- On window focus (`Dashboard.jsx:66-70`)

---

## 2. Reports screen — Sales tab

> Source: `electron/ipc/reports.js:166-286`, `src/screens/Reports.jsx:289-345`

### Date range
- Start date + end date pickers
- Defaults to last 30 days

### KPIs (4)

| KPI | Calculation |
|---|---|
| Total Revenue | SUM(grand_total) in range |
| Total Bills | COUNT(*) in range |
| Average Bill Value | Total Revenue / Total Bills |
| Inventory Value | SUM(current_stock × cost_per_unit) |

### Charts

| Chart | Type | Data |
|---|---|---|
| Daily Revenue | Area | Per-day grand_total in range |
| Payment Methods | Pie | Cash/UPI/Card/Khata breakdown |
| Category Revenue | Bar | Revenue by menu category |
| Top Products | Bar | Top 10 items by revenue |

### CSV export
> Source: `electron/ipc/reports.js:288-328`

**Sales CSV columns:** Date, Bill Number, Table, Total, Payment Method, GST, Discount

**Inventory CSV columns:** Name, Category, Stock, Unit, Cost per Unit, Value

---

## 3. Reports screen — Analytics tab

> Source: `src/screens/Reports.jsx:347-393`

Same data as Sales tab, presented with analytics focus. No additional queries.

---

## 4. Reports screen — End of Day tab

> Source: `electron/ipc/reports.js:364-510`, `src/screens/Reports.jsx:142-282`

### Date navigation
- Date picker + left/right arrows
- Defaults to today

### Summary cards (5)

| Card | Value |
|---|---|
| Bills | COUNT(*) for date |
| Food Sales | SUM(food_subtotal) for date |
| Liquor Sales | SUM(liquor_subtotal) for date |
| Grand Total | SUM(grand_total) for date |
| Discount | SUM(discount_amount) for date |

### vs Yesterday
> Source: `electron/ipc/reports.js:464-477`

```javascript
const yesterdayTotal = ... // sum for date - 1
const change = yesterdayTotal > 0
  ? ((todayTotal - yesterdayTotal) / yesterdayTotal * 100).toFixed(1)
  : null
```
- Shows percentage change (green ↑ / red ↓)
- Shows absolute difference

### Payment breakdown
> Source: `electron/ipc/reports.js:391-407`

| Method | Calculation |
|---|---|
| Cash | SUM(grand_total) WHERE payment_method='cash' |
| UPI | SUM(grand_total) WHERE payment_method='upi' |
| Card | SUM(grand_total) WHERE payment_method='card' |
| Khata | SUM(grand_total) WHERE khata_status='pending' OR 'collected' |

### Top 10 items
> Source: `electron/ipc/reports.js:409-425`

```sql
SELECT item_name, SUM(quantity) as qty, SUM(quantity * unit_price) as revenue
FROM order_items oi
JOIN bills b ON b.order_id = oi.order_id
WHERE date(b.paid_at) = ?
GROUP BY item_name
ORDER BY revenue DESC
LIMIT 10
```

### Hourly breakdown
> Source: `electron/ipc/reports.js:426-441`

Per-hour (0-23) bill count and revenue for the date. Displayed as bar chart.

### Table performance
> Source: `electron/ipc/reports.js:444-461`

Per-table: bill count, total revenue, average bill value for the date.

### Shift summary
> Source: `electron/ipc/reports.js:480-494`

If a shift was open/closed on the date:
- Opening time, closing time
- Opening cash, closing cash, expected, variance
- Bills count, sales total

### Actions
- **Print** — `window.print()` (browser print)
- **Share as Text** — Copies summary to clipboard as formatted text

> Source: `src/screens/Reports.jsx:73-90`

---

## 5. Liquor margin report

> Source: `electron/ipc/reports.js:330-362`

### Handler
```javascript
ipcMain.handle('reports:liquorMargin', (_, startDate, endDate) => {
  // Per liquor item:
  // revenue = SUM(quantity * unit_price) from bills in range
  // total_cost = SUM(quantity * (cost_per_unit / bottle_size_ml * peg_size_ml))
  // total_margin = revenue - total_cost
})
```

### Status
- **Exposed in preload** — `window.api.reports.liquorMargin(start, end)`
- **No UI button found** — Reports.jsx does not call this method
- **Available for future UI** or custom integrations

---

## 6. CSV export details

> Source: `electron/ipc/reports.js:288-328`

### Sales CSV
```
Date,Bill Number,Table,Total,Payment Method,GST,Discount
2024-01-15,BILL-0001,T-01,525,cash,25,0
2024-01-15,BILL-0002,T-02,1280,upi,280,0
...
```

### Inventory CSV
```
Name,Category,Stock,Unit,Cost per Unit,Value
Kingfisher,Beer,24,Bottles,150,3600
...
```

### Implementation
- Returns CSV as string
- Frontend creates Blob and triggers download
- File saved to Downloads

---

## 7. Excise exports

> Source: `electron/ipc/excise.js:602-727`, `src/screens/ExciseRegister.jsx:129-147`

| Export | Format | Output |
|---|---|---|
| Daily Register | PDF | `excise-register-{date}.pdf` in Downloads |
| Daily Register | CSV | Download |
| Daily Register | Print | Browser print |
| Monthly Statement | PDF | `excise-monthly-{monthCode}.pdf` in Downloads |
| Monthly Statement | CSV | Download |
| Monthly Statement | Print | Browser print |

See `11-EXCISE-RULES.md` for details.

---

## 8. Diagnostics export

> Source: `src/screens/Diagnostics.jsx`, `electron/ipc/help.js:42-68`

- Export system info as JSON
- Includes: OS, app, database, memory info

---

## 9. What is NOT supported

| Feature | Status |
|---|---|
| PDF export of sales reports | NOT FOUND (CSV + browser print only) |
| Custom report builder | NOT FOUND |
| Scheduled report email | NOT FOUND |
| Profit & Loss statement | NOT FOUND |
| Balance sheet | NOT FOUND |
| Day-wise comparison chart | NOT FOUND (EOD shows vs yesterday only) |
| Month-wise comparison | NOT FOUND |
| Yearly summary | NOT FOUND |
| Tax liability report | NOT FOUND |
| Customer-wise sales report | NOT FOUND |
| Waiter/cashier-wise sales report | NOT FOUND |
| Table-wise historical report | NOT FOUND (EOD only) |
| Export to Excel (.xlsx) | NOT FOUND (CSV only) |
| Export to Google Sheets | NOT FOUND |

---

## Confidence

| Report | Confidence |
|---|---|
| Dashboard 5 KPIs + 2 charts + 2 lists | High |
| Sales tab: 4 KPIs + 4 charts + CSV | High |
| EOD: 5 cards + vs yesterday + payment + top 10 + hourly + tables + shift | High |
| Liquor margin handler exists but no UI | High |
| CSV export for sales + inventory | High |
| Excise PDF export | High |
| No PDF export for sales reports | High |
| No scheduled/email reports | High |
