# 10 — Tax, GST & Excise Rules

**Confidence:** High (verified against `TablesPOS.jsx`, `billing.js`, `excise.js`, `settingsStore.js`, `schema.js`)

> Source: `src/screens/TablesPOS.jsx:614-635, 866-873`, `src/store/settingsStore.js:22-23`, `database/schema.js:82-87`, `electron/ipc/excise.js:105-727`, `electron/ipc/billing.js:1748-1778`

---

## 1. GST (Goods & Services Tax)

### Configuration
> Source: `src/store/settingsStore.js:22-23`, `src/screens/Settings.jsx`

| Setting key | Default | Applies to |
|---|---|---|
| `food_gst_percent` | 5 (%) | Food items |
| `liquor_gst_percent` | 28 (%) | Liquor items (treated as excise) |
| `currency_symbol` | ₹ | Display |

Both rates are configurable in Settings (owner only).

### Calculation
> Source: `src/screens/TablesPOS.jsx:627-635, 866-873`

**Food GST:**
```
food_gst_amount = food_subtotal × food_gst_percent / 100
```

**Liquor Excise (stored as liquor_excise_*):**
```
liquor_excise_amount = liquor_subtotal × liquor_gst_percent / 100
```

**Important:** The setting `liquor_gst_percent` is used as the liquor excise rate. The system does not separately model GST on liquor + excise on liquor — it uses a single rate labeled "Liquor GST %" in settings but stored as `liquor_excise_percent` on the bill.

### Tax-exclusive pricing
> Source: `src/screens/TablesPOS.jsx:630-635`

```
taxable_amount = subtotal - discount_amount
gst_amount = taxable_amount × gst_rate / 100
grand_total = taxable_amount + gst_amount
```

Tax is **added** to the subtotal. Prices entered in the menu are tax-exclusive (pre-tax).

### Discount interaction with tax
> Source: `src/screens/TablesPOS.jsx:630-632`

Discount is applied to the **combined subtotal** (food + liquor) **before** tax calculation:
```
discount_amount = (percent: subtotal × value/100) OR (fixed: min(value, subtotal))
taxable_amount = subtotal - discount_amount
food_gst_amount = food_subtotal × food_gst_percent / 100
liquor_excise_amount = liquor_subtotal × liquor_gst_percent / 100
grand_total = taxable_amount + food_gst_amount + liquor_excise_amount
```

**Note:** The discount reduces the taxable_amount, but food_gst and liquor_excise are calculated on the **full** food_subtotal and liquor_subtotal (not the discounted portions). This is a simplification — the discount is subtracted from the grand total calculation, not proportionally from food and liquor subtotals.

### Receipt display
> Source: `electron/ipc/billing.js:1748-1778`

Receipt shows separately:
- Food Items: Rs. {food_subtotal}
- Liquor Items: Rs. {liquor_subtotal}
- Subtotal: Rs. {subtotal}
- Food GST ({food_gst_percent}%): Rs. {food_gst_amount}
- Excise ({liquor_excise_percent}%): Rs. {liquor_excise_amount}
- Discount (if any): Rs. {discount_amount}
- Grand Total: Rs. {grand_total}

### What is NOT supported
- **CGST/SGST/IGST split** — NOT FOUND. System uses a single GST rate per category.
- **Tax-inclusive pricing** — NOT FOUND. All pricing is tax-exclusive.
- **HSN/SAC codes** — NOT FOUND. No HSN codes on items or receipts.
- **GSTR-1/GSTR-3B export** — NOT FOUND. No GST return format export.
- **Reverse charge** — NOT FOUND.
- **Composition scheme** — NOT FOUND.

---

## 2. Liquor Excise

### Excise licence configuration
> Source: `src/screens/Settings.jsx` (Excise section)

| Setting key | Purpose | Example values |
|---|---|---|
| `excise_licence_number` | FL Licence Number | — |
| `excise_licence_type` | Licence Type | FL-III, FL-BR-II, CL-III |
| `excise_district` | Excise Zone/District | — |
| `excise_capacity` | Licensed Capacity | — |

These appear on excise register exports.

### Daily Register (Form FLR 1/A)
> Source: `electron/ipc/excise.js:105-246`

**Per brand, per date:**

| Field | Source |
|---|---|
| `brand_id` | inventory_items.id (where is_liquor=1) |
| `brand_name` | inventory_items.name |
| `category` | inventory_items.category |
| `bottle_size_ml` | inventory_items.bottle_size_ml |
| `opening_stock` | Calculated: current_stock + today's out movements - today's in movements |
| `purchased_today` | stock_movements where type='in' and date = selected date |
| `sold_today` | stock_movements where type='out' and date = selected date |
| `closing_stock` | opening_stock + purchased_today - sold_today |
| `purchase_details` | Array of {invoice_number, tp_number, tp_date, supplier_name} from purchases on date |
| `sales_breakdown` | Array of {peg_size, total_pegs, peg_size_ml, total_ml} from bills on date |

**Legal bottle size buckets in PDF:** 2000ml, 1000ml, 750ml, 500ml, 375ml, 180ml, 90ml, 60ml, 30ml

### Monthly Statement (Form FLR-4)
> Source: `electron/ipc/excise.js`

**Per brand, per month:**
- Opening stock (first day of month)
- Total purchased (sum of 'in' movements in month)
- Total sold (sum of 'out' movements in month)
- Closing stock (last day of month)

### PDF export
> Source: `electron/ipc/excise.js:602-634, 695-727`

- Uses Electron's `webContents.printToPDF()`
- HTML rendered in hidden BrowserWindow
- Saved to user's Downloads folder
- Daily: `excise-register-{date}.pdf`
- Monthly: `excise-monthly-{monthCode}.pdf`
- File save dialog shown

### CSV export
> Source: `src/screens/ExciseRegister.jsx:129-147`

- Both daily and monthly can be exported as CSV
- Opens in Excel

### Print
> Source: `src/screens/ExciseRegister.jsx`

- Browser print functionality (window.print)

### Access control
> Source: `src/App.jsx:346-350`

- Route `/excise` wrapped in `RoleGuard` with `['owner','manager']`
- Sidebar item hidden for other roles

### Excise compliance caveat

> **RULE 3 compliance:** The software *generates* FLR 1/A and FLR-4 format registers. The repository does **not** contain a claim that these formats are government-certified or legally compliant for any specific Indian state. Whether the output matches a specific state's current statutory template must be verified by the operator/accountant. Marketing copy must say "generates FLR 1/A and FLR-4 style registers" — not "government-compliant" or "legally certified."

---

## 3. Transport Permit (TP) tracking

> Source: `database/schema.js:186-187`, `electron/ipc/purchases.js:192-203`

### Fields
- `purchases.tp_number` — Transport Permit number
- `purchases.tp_date` — Transport Permit date

### Workflow
1. Purchase created as draft (TP may be empty)
2. When confirming draft → confirmed: TP number and date should be added
3. `purchases:updateTp` handler allows updating TP details independently
4. TP details appear in excise daily register's `purchase_details`

### Relevance
TP (Transport Permit) is required for legal liquor procurement in most Indian states. Tracking it enables excise compliance reporting.

---

## 4. Tax-related reports

### Sales by date report
> Source: `electron/ipc/reports.js:166-191`

Returns per day: total, bill_count, gst_total, discount_total

### End-of-day report
> Source: `electron/ipc/reports.js:364-510`

Returns: bill_count, grand_total, food_total, food_gst, liquor_total, total_discount, payment breakdown, top items, hourly, tables, shift info

### Liquor margin report
> Source: `electron/ipc/reports.js:330-362`

Per liquor item: revenue, total_cost (based on peg cost), total_margin
```
total_cost = SUM(quantity × (cost_per_unit / bottle_size_ml × peg_size_ml))
total_margin = revenue - total_cost
```

---

## 5. Tax calculation examples

### Example 1: Food-only bill
- Food items: ₹500
- Liquor items: ₹0
- Discount: none
- Food GST (5%): ₹25
- Liquor excise: ₹0
- Grand total: ₹525

### Example 2: Liquor-only bill
- Food items: ₹0
- Liquor items: ₹1000
- Discount: none
- Food GST: ₹0
- Liquor excise (28%): ₹280
- Grand total: ₹1280

### Example 3: Mixed bill with discount
- Food items: ₹400
- Liquor items: ₹800
- Subtotal: ₹1200
- Discount: 10% → ₹120
- Taxable amount: ₹1080
- Food GST (5% of food_subtotal ₹400): ₹20
- Liquor excise (28% of liquor_subtotal ₹800): ₹224
- Grand total: ₹1080 + ₹20 + ₹224 = ₹1324

> **Note:** As observed in section 1, food GST and liquor excise are calculated on the **full** subtotals, not the discounted portions. The discount reduces the grand total via the taxable_amount, but the tax lines show the full-rate amounts. This is a simplification that may or may not match the operator's accounting practice.

---

## 6. Settings that affect tax

| Setting | Affects | Default |
|---|---|---|
| `food_gst_percent` | Food GST rate on bills | 5 |
| `liquor_gst_percent` | Liquor excise rate on bills | 28 |
| `bill_prefix` | Bill number prefix | BILL |
| `bill_starting_number` | Starting bill number | 1 |
| `service_charge_enabled` | Service charge on/off | — |
| `service_charge_percent` | Service charge % | 10 |
| `currency_symbol` | Display symbol | ₹ |
| `restaurant_gstin` | Printed on receipts | — |
| `license_number` | Bar license, printed on receipts | — |
| `excise_licence_number` | Excise register header | — |
| `excise_licence_type` | Excise register header | FL-III/FL-BR-II/CL-III |
| `excise_district` | Excise register header | — |
| `excise_capacity` | Excise register header | — |

---

## Confidence

| Rule | Confidence |
|---|---|
| Food GST 5% default, liquor excise 28% default | High |
| Tax-exclusive pricing | High |
| Food/liquor split on bills | High |
| FLR 1/A daily register format | High |
| FLR-4 monthly statement format | High |
| PDF export via printToPDF | High |
| TP tracking on purchases | High |
| No CGST/SGST/IGST split | High |
| No HSN/SAC codes | High |
| No GSTR export | High |
| Tax calculated on full subtotals (not discounted portions) | High |
| Service charge integration | Medium (settings exist, exact billing integration not fully traced) |
