# 26 — Product Strengths

**Confidence:** High (each strength verified against source code)

> Source: All `electron/ipc/*.js`, `src/screens/*.jsx`, `database/schema.js`, `electron/main.js`

---

## 1. India-specific design (not a generic POS)

HotelBarDost is **purpose-built for Indian bars and restaurants**, not a generic POS retrofitted for India.

| Strength | Evidence |
|---|---|
| Food GST + liquor excise split on every bill | `TablesPOS.jsx:627-635, 866-873` |
| Peg-size billing (30/60/90/180/.../2000 ml) | `MenuItems.jsx:407-420`, `pricing.js` |
| Bottle-to-peg automatic stock deduction | `billing.js:183-242` |
| FLR 1/A daily excise register with PDF | `excise.js:105-246, 602-634` |
| FLR-4 monthly excise statement with PDF | `excise.js:695-727` |
| TP (Transport Permit) tracking on purchases | `schema.js:186-187`, `purchases.js:192-203` |
| Khata (customer credit) with partial collection | `billing.js:1135-1306` |
| English + Marathi bilingual UI | `translations.js`, `langStore.js` |
| ₹ (INR) currency default | `settingsStore.js` |
| 90+ pre-seeded Indian liquor brands | `db.js:258-335` |

**Marketing angle:** "Built ground-up for Indian bar-restaurant compliance — not a foreign POS with Indian tax bolted on."

---

## 2. Offline-first reliability

| Strength | Evidence |
|---|---|
| No internet required | Fully offline, no network code |
| No cloud dependency | All data local |
| No subscription for core function | Perpetual license after activation |
| Works on single PC | Single-terminal, no server needed |
| Survives internet outages | No connectivity checks |

**Marketing angle:** "Works without internet. Your business never stops because of a connectivity issue."

---

## 3. Robust data safety

| Strength | Evidence |
|---|---|
| Dual-location backups (userData + Documents) | `backup.js:23-84` |
| Atomic writes with integrity validation | `backup.js:45, 56, 80` |
| Auto-backup on version change (pre-migration) | `db.js:86-586` |
| Daily auto-backup | `db.js` (initDb step 15) |
| Auto-backup on shift close (90 retention) | `shifts.js:73-105` |
| Corruption detection + auto-restore | `db.js:699-1091` |
| Safety backup before manual restore | `backup.js:104-160` |
| Corrupted DB preserved for forensic analysis | `db.js` (preserveCorruptedDatabase) |
| Registry backup of license + settings | `license.js:11-35, 210-284` |
| Backup rotation (15/20/90) | `backup.js:69-70`, `shifts.js:96` |

**Marketing angle:** "Triple-redundant backup system. Your data survives even if your computer doesn't."

---

## 4. Liquor-specific intelligence

| Strength | Evidence |
|---|---|
| Automatic peg-price calculation from cost + commission | `pricing.js:4-23` |
| Commission types: fixed (₹/bottle) and percent | `schema.js:153-154` |
| Live peg-size price preview (30/60/90/180 ml) | `BarStock.jsx:396-418` |
| Counter stock deducted first (working stock) | `inventory.js:116-142` |
| Store ↔ counter transfers | `inventory.js:206-328` |
| Low counter stock warning on billing | `billing.js` (lowCounterWarning) |
| Liquor margin report (revenue vs cost) | `reports.js:330-362` |
| Brand-wise excise reporting | `excise.js:105-246` |

**Marketing angle:** "Smart liquor inventory — from bottle to peg to bill, automatically."

---

## 5. Comprehensive role-based access

| Strength | Evidence |
|---|---|
| 5 distinct roles | `schema.js:20` |
| Role-based sidebar visibility | `Sidebar.jsx:76` |
| Route-level RoleGuard | `App.jsx:160-175` |
| AuthGuard on all authenticated routes | `App.jsx:153-158` |
| Owner auto-login (convenience) | `authStore.js:72-117` |
| PIN login (fast for staff) | `auth.js:104-122` |
| Idle lock (15 min) | `App.jsx:82-119` |
| PIN on window resume (5 min) | `main.js:141-164` |
| Cannot deactivate only owner | `users.js` (toggleActive) |

**Marketing angle:** "Right access for the right person — from owner to bartender."

---

## 6. Shift-based cash control

| Strength | Evidence |
|---|---|
| Shift open with opening cash | `shifts.js:44-58` |
| Shift close with cash reconciliation | `shifts.js:60-111` |
| Expected cash = opening + cash sales | `TopBar.jsx:138-139` |
| Variance calculation | `TopBar.jsx:139` |
| Large shortfall warning (>₹100) | `TopBar.jsx:161-165` |
| Auto-backup on shift close | `shifts.js:73-105` |
| Shift stats (bills, sales, payment breakdown) | `shifts.js:128-176` |
| Shift summary in EOD report | `reports.js:480-494` |

**Marketing angle:** "End every day with confidence — cash reconciliation built in."

---

## 7. Rich reporting

| Strength | Evidence |
|---|---|
| Dashboard with 5 KPIs + 2 charts + 2 lists | `Dashboard.jsx:49-258` |
| Sales analytics with 4 KPIs + 4 charts | `Reports.jsx:289-393` |
| End-of-day report with vs-yesterday comparison | `reports.js:364-510` |
| Hourly breakdown | `reports.js:426-441` |
| Table performance | `reports.js:444-461` |
| Top 10 items | `reports.js:409-425` |
| CSV export (sales + inventory) | `reports.js:288-328` |
| Browser print | `Reports.jsx:73-75` |
| Share EOD as text (clipboard) | `Reports.jsx:77-90` |
| Auto-refresh dashboard (30s) | `Dashboard.jsx:62` |

**Marketing angle:** "Know your numbers — daily, weekly, monthly."

---

## 8. User-friendly setup

| Strength | Evidence |
|---|---|
| 6-step setup wizard | `auth.js` (setup), `Login.jsx` |
| Auto-seed 10 tables + 19 menu items | `db.js:588-697, 959-995` |
| Auto-seed 90+ liquor brands | `db.js:258-335` |
| Auto-seed 3 categories | `db.js` (migration 15) |
| Auto-generate liquor menu items | `db.js` (migration 14) |
| Configurable tax rates | `Settings.jsx:177-200` |
| Configurable printer | `Settings.jsx:227-250` |
| In-app documentation | `Documentation.jsx` |
| In-app support contact | `ContactSupport.jsx` |

**Marketing angle:** "Running in 10 minutes — not 10 hours."

---

## 9. Flexible payment options

| Strength | Evidence |
|---|---|
| Cash, UPI, Card, Khata | `TablesPOS.jsx:2472-2484` |
| Khata (credit) with partial collection | `billing.js:1135-1306` |
| Customer-wise khata summary | `billing.js:1212-1306` |
| Recently collected view | `billing.js:1279-1295` |

**Marketing angle:** "Every way your customers pay — including Khata for regulars."

---

## 10. Receipt quality

| Strength | Evidence |
|---|---|
| Food/liquor split on receipt | `billing.js:1748-1778` |
| GST and excise shown separately | `billing.js:1748-1778` |
| GSTIN printed | `billing.js:1748-1778` |
| License number printed | `billing.js:1748-1778` |
| Custom footer text | `billing.js:1748-1778` |
| Logo emoji support | `billing.js:1748-1778` |
| 58mm and 80mm paper support | `billing.js:1606-1808` |
| Configurable copies (1 or 2) | `Settings.jsx` |
| Auto-print on bill generation | `billing.js:11-324` |
| Reprint any bill | `billing.js:749-885` |

**Marketing angle:** "Professional receipts that meet Indian tax display requirements."

---

## 11. Operational tools

| Strength | Evidence |
|---|---|
| Pegs calculator (in TopBar) | `TablesPOS.jsx:1641-1713` |
| Change calculator | `TopBar.jsx` |
| General calculator | `TopBar.jsx` |
| Quick stats utility | `TopBar.jsx` |
| Barcode scanning | `menu.js` (findByBarcode) |
| Held orders (resume later) | `orders.js:235-291` |
| Force reset stuck tables | `tables.js:121-148` |
| Diagnostics export (for support) | `help.js:42-68` |

**Marketing angle:** "Tools your staff actually use — built into the POS."

---

## 12. Affordable total cost of ownership

| Factor | Value |
|---|---|
| License | One-time perpetual (machine-bound) |
| Annual maintenance | ₹4,000 INR |
| No monthly subscription | Verified |
| No per-transaction fees | Verified |
| No cloud fees | Verified |
| Runs on existing PC | No special hardware |

**Marketing angle:** "₹4,000/year. No subscriptions. No per-bill fees. No surprises."

---

## Confidence

| Strength | Confidence |
|---|---|
| India-specific design | High |
| Offline-first | High |
| Robust data safety | High |
| Liquor-specific intelligence | High |
| Role-based access | High |
| Shift cash control | High |
| Rich reporting | High |
| User-friendly setup | High |
| Flexible payments | High |
| Receipt quality | High |
| Operational tools | High |
| Affordable TCO | High |
