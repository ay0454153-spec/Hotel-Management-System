# 11 — Excise Rules

**Confidence:** High (verified against `electron/ipc/excise.js:105-727`, `src/screens/ExciseRegister.jsx`)

> Source: `electron/ipc/excise.js`, `src/screens/ExciseRegister.jsx:28-147`, `database/schema.js:186-187`

---

## 1. Excise register overview

HotelBarDost generates two excise register formats for liquor compliance reporting:

| Register | Format | Frequency | PDF export |
|---|---|---|---|
| Daily Register | Form FLR 1/A | Per date | Yes (to Downloads) |
| Monthly Statement | Form FLR-4 | Per month | Yes (to Downloads) |

**Access:** Owner and manager only (RoleGuard on `/excise` route + sidebar visibility).

---

## 2. Daily Register (Form FLR 1/A)

> Source: `electron/ipc/excise.js:105-246`

### Data structure (per brand, per date)

```javascript
{
  brand_id,           // inventory_items.id
  brand_name,         // inventory_items.name
  category,           // inventory_items.category (Whisky, Rum, Vodka, etc.)
  bottle_size_ml,     // inventory_items.bottle_size_ml
  opening_stock,      // Calculated: current + today's out - today's in
  purchased_today,    // Sum of stock_movements type='in' on date
  sold_today,         // Sum of stock_movements type='out' on date
  closing_stock,      // opening + purchased - sold
  purchase_details: [{ invoice_number, tp_number, tp_date, supplier_name }],
  sales_breakdown: [{ peg_size, total_pegs, peg_size_ml, total_ml }]
}
```

### Opening stock calculation
```
opening_stock = current_stock + sold_today - purchased_today
```
(Reverse-engineered from current state + today's movements)

### Closing stock calculation
```
closing_stock = opening_stock + purchased_today - sold_today
```

### Sales breakdown by peg size
For each peg size sold on the date:
- `peg_size` — the peg size label
- `total_pegs` — count of pegs sold
- `peg_size_ml` — ml per peg
- `total_ml` — total ml sold at this peg size

### Legal bottle size buckets in PDF
> Source: `electron/ipc/excise.js:352-357`

The PDF organizes brands by bottle size buckets: 2000ml, 1000ml, 750ml, 500ml, 375ml, 180ml, 90ml, 60ml, 30ml

### Purchase details
For each brand, shows purchases made on the date:
- Invoice number
- TP (Transport Permit) number
- TP date
- Supplier name

---

## 3. Monthly Statement (Form FLR-4)

> Source: `electron/ipc/excise.js`

### Data structure (per brand, per month)

- Opening stock (first day of month)
- Total purchased (sum of 'in' movements in month)
- Total sold (sum of 'out' movements in month)
- Closing stock (last day of month)

### Aggregation
- Groups by brand (inventory_items with is_liquor=1)
- Sums all stock movements within the month
- Categories sorted alphabetically in report

---

## 4. PDF export

> Source: `electron/ipc/excise.js:602-634, 695-727`

### Implementation
```javascript
async function exportPdfFromHtml(win, html, title, defaultPath, pdfOptions = {}) {
  const result = await dialog.showSaveDialog(win, {
    title,
    defaultPath,
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
  })
  const pdfWindow = new BrowserWindow({ show: false, webPreferences: { ... } })
  await pdfWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`)
  const buffer = await pdfWindow.webContents.printToPDF({
    printBackground: true,
    ...pdfOptions
  })
  fs.writeFileSync(filePath, buffer)
  pdfWindow.destroy()
}
```

### Output files
- Daily: `excise-register-{date}.pdf` (saved to Downloads)
- Monthly: `excise-monthly-{monthCode}.pdf` (saved to Downloads)

### HTML builders
- `buildDailyPdfHtml(meta, data)` — renders FLR 1/A format
- `buildMonthlyPdfHtml(meta, data)` — renders FLR-4 format

### Metadata included
- Restaurant name, address, GSTIN
- Excise licence number, type, district, capacity
- Date/month of report

---

## 5. CSV export

> Source: `src/screens/ExciseRegister.jsx:129-147`

- Both daily and monthly can be exported as CSV
- Opens in Excel for further manipulation

---

## 6. Print

> Source: `src/screens/ExciseRegister.jsx`

- Uses browser print functionality (`window.print`)
- Print CSS hides sidebar/topbar

---

## 7. Excise licence configuration

> Source: `src/screens/Settings.jsx` (Excise section)

| Setting | Purpose | Example |
|---|---|---|
| `excise_licence_number` | FL Licence Number | — |
| `excise_licence_type` | Licence Type | FL-III, FL-BR-II, CL-III |
| `excise_district` | Excise Zone/District | — |
| `excise_capacity` | Licensed Capacity | — |

These appear in the header of exported PDFs and printed registers.

---

## 8. TP (Transport Permit) tracking

> Source: `database/schema.js:186-187`, `electron/ipc/purchases.js:192-203`

### Fields on purchases table
- `tp_number` — Transport Permit number
- `tp_date` — Transport Permit date

### Workflow
1. Purchase created (TP may be empty for draft)
2. When confirming (draft → confirmed): add TP number and date
3. `purchases:updateTp` handler allows updating TP independently
4. TP details appear in excise daily register's `purchase_details` array

### Relevance
TP is required for legal liquor procurement in most Indian states. Tracking it enables:
- Excise compliance reporting
- Audit trail for liquor purchases
- Matching purchases to permits

---

## 9. Liquor categories

> Source: `electron/ipc/excise.js:352-357`, `database/db.js` (migration 15)

Default liquor categories (seeded):
- Beer
- Gin
- Rum
- Vodka
- Whisky
- Wine

Categories are free-text on `inventory_items.category` (not a separate table). The excise register groups and sorts by this field.

---

## 10. Stock movement integration

The excise register relies on `stock_movements` table:

| Movement type | Excise interpretation |
|---|---|
| `in` (reference_type='purchase') | Purchased today / this month |
| `out` (reference_type='bill') | Sold today / this month |
| `out` (reference_type='bar_order') | Sold via bar order |
| `adjustment` | Stock correction (affects opening/closing) |
| `issue_to_counter` | Internal transfer (no excise impact) |
| `return_to_store` | Internal transfer (no excise impact) |

**Important:** Only `in` and `out` movements affect the excise register's purchased/sold calculations. Transfers (issue_to_counter, return_to_store) do not change current_stock and thus do not affect excise reporting.

---

## 11. Compliance caveat

> **RULE 3 compliance:** The software *generates* FLR 1/A and FLR-4 *style* registers. The repository does **not** contain:
> - A claim that the output is government-certified
> - A claim that the formats match any specific Indian state's current statutory template
> - A claim of legal compliance
> - A warranty of regulatory accuracy
>
> Marketing copy must say "generates FLR 1/A and FLR-4 style excise registers" — not "government-compliant," "legally certified," or "regulatory-approved." Whether the output matches a specific state's current format must be verified by the operator/accountant.

---

## 12. What is NOT supported

- **State-specific excise formats** — NOT FOUND. Only FLR 1/A and FLR-4.
- **Excise payment tracking** — NOT FOUND. No excise duty payment records.
- **Excise return filing** — NOT FOUND. No filing integration.
- **Brand rate master** — NOT FOUND. No MRP/brand rate configuration.
- **Label/barcode generation** — NOT FOUND.
- **Age verification tracking** — NOT FOUND.

---

## Confidence

| Rule | Confidence |
|---|---|
| FLR 1/A daily register format | High |
| FLR-4 monthly statement format | High |
| PDF export via printToPDF to Downloads | High |
| CSV export | High |
| Opening/closing stock formulas | High |
| Sales breakdown by peg size | High |
| TP tracking on purchases | High |
| Excise licence fields in settings | High |
| Owner/manager only access | High |
| Not government-certified | High (absence of claim) |
