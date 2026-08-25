# 25 — Gap Analysis & Missing Features

**Confidence:** High (every "NOT FOUND" verified by direct code inspection and second-pass scan)

> Source: All `electron/ipc/*.js`, all `src/screens/*.jsx`, `database/schema.js`, second-pass scan results

---

## 1. Purpose

This document catalogs features that are **NOT FOUND** in the HotelBarDost codebase. Each entry has been verified by:
- Direct reading of relevant source files
- Grep/search for related terms
- Second-pass scan for hidden routes, handlers, exports

These gaps define the **honest boundary** of what can be marketed. Features listed here **must not be advertised** as implemented.

---

## 2. Critical gaps (affect core operations)

### G1. KOT/bar orders not integrated into billing
> Source: `electron/ipc/billing.js`, `electron/ipc/kot.js`, `electron/ipc/bar.js`, `src/screens/KitchenOrders.jsx`, `src/screens/BarOrders.jsx`

**What exists:**
- `kot_tickets` and `bar_orders` tables in schema
- `electron/ipc/kot.js` and `electron/ipc/bar.js` handlers
- Status flows: new → preparing → ready → delivered (KOT), new → preparing → ready → served (bar)
- Bar order 'served' auto-deducts stock

**What's missing:**
- Main POS billing **bypasses** KOT and bar_orders tables
- Billing creates orders + bills directly, deducts liquor stock at bill generation
- KitchenOrders.jsx shows **history** of paid food bills, not a live KOT queue
- BarOrders.jsx shows **history** of paid liquor bills, not a live bar ticket queue
- No KOT printing
- No KOT cancellation
- No multi-station routing (kitchen vs bar vs dessert station)
- No active queue UI for kitchen/bar staff

**Impact:** Cannot market "integrated kitchen display system" or "live KOT routing." The KOT/bar infrastructure is **partially implemented backend** with **no active operational UI**.

### G2. No refunds
> Source: `electron/ipc/billing.js` (no refund handler)

**What's missing:**
- No refund handler
- No refund records in schema
- No refund payment method
- No refund receipt

**Impact:** Cannot process returns or refunds. Bill cancellation exists but does not reverse payment or inventory.

### G3. Bill cancellation does not reverse inventory
> Source: `electron/ipc/billing.js:1475-1541`

**What exists:** `billing:cancelBill` marks order as 'cancelled' and frees the table.
**What's missing:** Does NOT restore liquor stock that was deducted at bill generation.

**Impact:** Cancelled bills leave phantom stock deductions. Inventory becomes inaccurate over time if cancellations are frequent.

### G4. No split payments
> Source: `electron/ipc/billing.js:417-618`

**What's missing:** Cannot pay a single bill with multiple methods (e.g., ₹500 cash + ₹1000 UPI).

**Impact:** Customers who want to split payment across methods must be billed as separate transactions.

### G5. No table transfer / merge / split bills
> Source: `electron/ipc/tables.js`, `electron/ipc/orders.js`

**What's missing:**
- Cannot transfer order from one table to another
- Cannot merge two tables' orders into one bill
- Cannot split one table's bill into multiple bills

**Impact:** Common restaurant workflows (table moves, group splitting) are not supported.

---

## 3. Inventory gaps

### G6. No breakage/wastage tracking
> Source: `electron/ipc/inventory.js`

**What exists:** Manual 'out' adjustment with notes.
**What's missing:** Dedicated breakage/wastage category, reason codes, reporting.

### G7. No complimentary consumption tracking
> Source: `electron/ipc/inventory.js`

**What exists:** Manual 'out' adjustment.
**What's missing:** Complimentary category, recipient, approval workflow.

### G8. No recipe/ingredient-level tracking
> Source: `database/schema.js`

**What's missing:** No recipe table linking menu items to inventory ingredients. Kitchen consumption is not automatically deducted.

**Impact:** Kitchen stock must be manually adjusted. Food cost calculation is manual.

### G9. No formal stock reconciliation
> Source: `electron/ipc/inventory.js`

**What exists:** 'adjustment' movement type sets absolute stock.
**What's missing:** No formal reconciliation process (count → compare → adjust → approve).

### G10. No expiry/batch/lot tracking
> Source: `database/schema.js`

**What's missing:** No expiry_date, batch_no, lot_no fields on inventory items.

---

## 4. Purchases gaps

### G11. No supplier update/delete
> Source: `electron/ipc/purchases.js`

**What exists:** `purchases:addSupplier`, `purchases:getSuppliers`
**What's missing:** No update or delete handler for suppliers.

**Impact:** Incorrect supplier details cannot be corrected via UI.

### G12. No supplier balances / accounts payable
> Source: `database/schema.js`

**What's missing:** No supplier_balance field, no AP aging, no payment tracking per supplier.

### G13. No purchase returns
> Source: `electron/ipc/purchases.js`

**What's missing:** No return handler, no return stock movement type.

### G14. No payment tracking on purchases
> Source: `database/schema.js:191`

**What exists:** Status field (draft/confirmed/paid)
**What's missing:** No payment_amount, payment_date, payment_method fields.

**Impact:** 'paid' status has no financial detail.

### G15. total_amount = subtotal (tax not added)
> Source: `electron/ipc/purchases.js:82-84`

```javascript
const total = subtotal  // tax_amount calculated but not added
```

**Impact:** Purchase total does not include tax. May be intentional (tax-exclusive display) or a bug.

### G16. Stock-in updates current_stock only
> Source: `electron/ipc/purchases.js:120-133`

**What exists:** `UPDATE inventory_items SET current_stock = current_stock + ?`
**What's missing:** Does not update `store_stock` specifically.

**Impact:** Store/counter split becomes inaccurate after purchases. New stock is in current_stock but not allocated to store.

---

## 5. Khata gaps

### G17. No customer master / CRUD
> Source: `database/schema.js`

**What exists:** `khata_customer_name` on bills (free text)
**What's missing:** No customers table, no customer CRUD, no customer phone/email/address.

### G18. No credit limits
> Source: `electron/ipc/billing.js`

**What's missing:** No credit_limit field, no enforcement.

### G19. No due dates
> Source: `electron/ipc/billing.js`

**What's missing:** No due_date on bills, no aging enforcement (aging display only).

### G20. No SMS/WhatsApp reminders
> Source: Second-pass scan

**What's missing:** No notification integration for Khata payment reminders.

---

## 6. Reports gaps

### G21. No PDF export for sales reports
> Source: `electron/ipc/reports.js`

**What exists:** CSV export, browser print
**What's missing:** PDF export for sales/analytics/EOD reports (only excise has PDF).

### G22. No custom report builder
> Source: `electron/ipc/reports.js`

**What's missing:** No user-defined reports, no custom date groupings, no custom metrics.

### G23. No profit & loss / balance sheet
> Source: `electron/ipc/reports.js`

**What's missing:** No P&L statement, no balance sheet, no cash flow.

### G24. No customer-wise / waiter-wise reports
> Source: `electron/ipc/reports.js`

**What's missing:** Sales by customer, sales by cashier/waiter.

### G25. Liquor margin report has no UI
> Source: `electron/ipc/reports.js:330-362`, `src/screens/Reports.jsx`

**What exists:** `reports:liquorMargin` handler exposed in preload
**What's missing:** No button in Reports.jsx to call it.

---

## 7. User & security gaps

### G26. No custom roles
> Source: `database/schema.js:20`

**What exists:** 5 fixed roles (owner, manager, cashier, kitchen, bar)
**What's missing:** No role CRUD, no custom roles, no permission customization.

### G27. No audit log
> Source: Second-pass scan

**What's missing:** No audit_log table, no user action tracking.

### G28. No IPC role verification
> Source: `electron/ipc/*.js`

**What's missing:** No handler verifies caller's role. Authorization is UI-only.

### G29. PINs not hashed
> Source: `database/schema.js:19`

**What exists:** `pin TEXT` (plain text)
**What's missing:** No hashing of PINs.

### G30. No password recovery
> Source: `electron/ipc/auth.js`

**What's missing:** No email-based reset, no security questions. Manual via support or owner reset.

---

## 8. Technical gaps

### G31. No auto-update
> Source: `electron/main.js`, `package.json`

**What's missing:** No electron-updater, no update server, no update check.

### G32. No multi-terminal / LAN sync
> Source: Entire codebase

**What's missing:** No network database, no sync mechanism, no WebSocket.

### G33. No cloud backup
> Source: `electron/ipc/backup.js`

**What's missing:** No AWS S3, Google Drive, or any cloud backup integration.

### G34. No email/SMS notifications
> Source: Second-pass scan

**What's missing:** No email library, no SMS gateway, no notification service.

### G35. No test framework
> Source: `package.json`

**What's missing:** No jest, mocha, vitest, or any test runner. No test files.

### G36. No CI/CD config
> Source: Repository root

**What's missing:** No GitHub Actions, no GitLab CI, no Jenkinsfile.

### G37. No code signing
> Source: `package.json:41-77`

**What's missing:** No certificate config in electron-builder. Windows shows "Unknown Publisher."

### G38. No environment variable configuration
> Source: Second-pass scan

**What exists:** `dotenv` listed in dependencies
**What's missing:** No `.env` file, no `process.env` usage in code.

### G39. No scheduled jobs / cron
> Source: Second-pass scan

**What's missing:** No node-cron, no scheduled tasks. All automation is event-driven (shift close, version change, daily check on startup).

---

## 10. Documentation discrepancies

### D1. ₹14,000 vs ₹4,000 annual maintenance
- **Stale docs:** `QUICK_START_GUIDE.md`, `USER_GUIDE.md` headers mention ₹14,000
- **Verified:** `help.js:23`, `ADMIN_GUIDE.md:6`, `INSTALLATION_GUIDE.md:340` confirm **₹4,000**
- **Resolution:** Use ₹4,000. Flag ₹14,000 as stale.

### D2. Excise PDF described as "planned"
- **Stale docs:** Some docs describe excise export as planned/incomplete
- **Verified:** `electron/ipc/excise.js:602-727` implements PDF export
- **Resolution:** Excise PDF is implemented.

### D3. Automatic backup described as "not implemented"
- **Stale docs:** `INSTALLATION_GUIDE.md` says automatic backup is not implemented
- **Verified:** Code has auto-backup on version change, daily, and shift close
- **Resolution:** Automatic backup is implemented (event-driven, not scheduled).

### D4. Session timeout default discrepancy
- **Docs:** `INSTALLATION_GUIDE.md` says 12 hours
- **Code:** `App.jsx` defaults to 24 hours, `authStore.js` helper defaults to 12 hours
- **Resolution:** Document both. Actual default depends on code path.

---

## Confidence

| Gap | Confidence |
|---|---|
| KOT/bar not integrated into billing | High |
| No refunds | High |
| Cancel bill doesn't reverse inventory | High |
| No split payments | High |
| No table transfer/merge/split | High |
| No supplier update/delete | High |
| No customer master | High |
| No audit log | High |
| No IPC role verification | High |
| PINs plain text | High |
| No auto-update | High |
| No multi-terminal | High |
| No cloud backup | High |
| No email/SMS | High |
| No test framework | High |
| No code signing | High |
| All documentation discrepancies | High |
