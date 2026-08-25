# 35 — MASTER PRODUCT KNOWLEDGE

**Product:** HotelBarDost Bar & Restaurant Management System / HotelBarDost POS
**Version:** 1.0.0
**Company:** Mentark Tech Private Limited
**Document date:** 2026-08-14
**Confidence methodology:** Source code is the highest-confidence evidence. Existing docs are treated as potentially stale and cross-checked against code. All `VERIFIED` claims are directly traceable to source files.

---

## 1. Product identity

| Attribute | Verified value | Source |
|---|---|---|
| Product name | HotelBarDost Bar & Restaurant Management System / HotelBarDost POS | `package.json` |
| App name | HotelBarDost | `package.json` |
| Version | 1.0.0 | `package.json` |
| Company | Mentark Tech Private Limited | `electron/ipc/help.js:23` |
| Support contact | HotelBarDost | `electron/ipc/help.js` |
| Phone/WhatsApp | 8421470722 | `electron/ipc/help.js:30-39` |
| Support hours | 9 AM - 10 PM | `electron/ipc/help.js` |
| Email | hotelbardost@gmail.com | `electron/ipc/help.js` |
| Platform | Windows desktop (Electron) | `package.json`, `electron/main.js` |
| License | Perpetual, machine-bound | `electron/ipc/license.js`, `machineId.js` |
| Annual maintenance | **₹4,000 INR** | `help.js:23`, `ADMIN_GUIDE.md`, `INSTALLATION_GUIDE.md` |
| Trial period | 2 days | `license.js:8` |

> ⚠️ Stale value: Some older docs (`QUICK_START_GUIDE.md`, `USER_GUIDE.md`) list ₹14,000. Use ₹4,000.

---

## 2. One-sentence positioning

**HotelBarDost is an offline-first Windows desktop POS for Indian bars and restaurants that automates billing, peg-to-bottle liquor stock, GST/excise, Khata credit, and cash reconciliation.**

---

## 3. Target market

| Segment | Fit |
|---|---|
| Indian bars | Strong |
| Indian restaurants | Strong |
| Bar & restaurants (combined) | Strongest |
| Pubs and lounges | Strong |
| Maharashtra / Marathi-speaking operators | Strong |
| Single-terminal small-to-mid venues | Strong |
| Multi-counter / multi-outlet | Not supported |
| Cloud-first / SaaS buyers | Not fit |
| Mac/Linux users | Not supported |

---

## 4. Verified capabilities (quick-reference)

| Capability | Status |
|---|---|
| Table-based POS billing | VERIFIED |
| Food/liquor subtotal + GST split | VERIFIED |
| Peg-size billing | VERIFIED |
| Bottle-to-peg auto stock deduction | VERIFIED |
| 4 payment methods (cash, UPI, card, Khata) | VERIFIED |
| Khata credit with partial collection | VERIFIED |
| FLR 1/A daily excise register + PDF | VERIFIED |
| FLR-4 monthly excise statement + PDF | VERIFIED |
| TP tracking on liquor purchases | VERIFIED |
| Shift open/close with cash reconciliation | VERIFIED |
| 5 roles (owner/manager/cashier/kitchen/bar) | VERIFIED |
| Dual-location backup + auto-backup + restore | VERIFIED |
| 90+ Indian liquor brands pre-seeded | VERIFIED |
| English + Marathi UI | VERIFIED |
| 58mm/80mm thermal receipt printing | VERIFIED |
| Dashboard, sales, and EOD reports | VERIFIED |
| CSV export | VERIFIED |

---

## 5. Critical limitations (must not be advertised)

| Limitation | Evidence |
|---|---|
| Single-terminal only | `main.js:42-48` single-instance lock; no network code |
| No cloud / no sync | No cloud API or WebSocket found |
| No live KOT/bar queue | `KitchenOrders.jsx`/`BarOrders.jsx` show history only |
| No refunds | No refund handler in `billing.js` |
| No split payments | No split payment in `billing.js` |
| No table transfer/merge/split | Not in `tables.js` or `orders.js` |
| No customer master / CRM | No customers table |
| No auto-update | No electron-updater |
| No mobile app | No mobile code |
| No email/SMS | No email/SMS library found |
| No recipe / kitchen auto-consumption | No recipe table |
| No supplier balances | No AP tracking |
| No purchase returns | No return handler |
| PINs stored plain text | `database/schema.js:19` (`pin TEXT`) |
| No IPC role verification | Handlers don't verify caller role |

---

## 6. Important documentation discrepancies

| Discrepancy | Stale/incorrect | Verified |
|---|---|---|
| Annual maintenance | ₹14,000 in some older docs | **₹4,000** (code + current docs) |
| Excise PDF export | Described as planned in some docs | **Implemented** (`excise.js:602-727`) |
| Automatic backup | `INSTALLATION_GUIDE` says not implemented | **Implemented** (version change, daily, shift close) |
| Session timeout default | Docs say 12h | **24h** in `App.jsx`, **12h** in `authStore.js` (discrepancy) |

---

## 7. Technical stack

| Layer | Technology |
|---|---|
| Desktop | Electron 28.3.3 |
| UI | React 18.2.0, React Router DOM 6.22.3 |
| Build | Vite 5.2.10 |
| State | Zustand 4.5.2 |
| Styling | Tailwind CSS 3.4.3 |
| Database | sql.js 1.8.0 (WASM SQLite) |
| Auth | bcryptjs (passwords), plain text (PINs) |
| Packaging | electron-builder 24.13.3 (NSIS) |

---

## 8. Database essentials

- **Engine:** SQLite via sql.js (WASM)
- **File:** `%APPDATA%\samindra\samindra.db`
- **Tables:** 19
- **Migrations:** 16
- **Key tables:** users, tables, orders, order_items, bills, inventory_items, stock_movements, kot_tickets, bar_orders, purchases, suppliers, settings, shifts
- **Settings:** key-value store in `settings` table

---

## 9. Pricing

| Item | Value |
|---|---|
| Annual maintenance | **₹4,000 INR** |
| Trial | 2 days full-featured |
| License | Machine-bound, one-time activation (contact support) |
| Support | Phone/WhatsApp 8421470722, 9 AM - 10 PM |
| Support email | hotelbardost@gmail.com |

---

## 10. Support & contact

- **Phone/WhatsApp:** 8421470722
- **Email:** hotelbardost@gmail.com
- **Contact:** HotelBarDost
- **Hours:** 9 AM - 10 PM
- **Company:** Mentark Tech Private Limited

---

## 11. Key marketing messages (approved)

1. **"The offline POS made for Indian bars & restaurants."**
2. **"Peg-to-bottle liquor stock. GST and excise done right. Khata tracked. Shifts closed. Without internet."**
3. **"FLR 1/A and FLR-4 excise registers in one click."**
4. **"₹4,000/year. No per-bill fees. No subscriptions."**
5. **"Your data, on your PC, backed up automatically."**
6. **"English and Marathi. Built for Maharashtra."**

---

## 12. Claims to never make

- "Cloud-based"
- "Multi-terminal"
- "Mobile app"
- "Live KOT kitchen display"
- "Government-certified excise"
- "Online ordering"
- "Customer CRM/loyalty"
- "Auto-update"
- "₹14,000 annual maintenance"
- "SaaS"

---

## 13. Document index

| # | Document | Purpose |
|---|---|---|
| 01 | `01-PRODUCT-OVERVIEW.md` | Product identity, modules, workflow |
| 02 | `02-COMPLETE-FEATURE-INVENTORY.md` | 248 verified features + gaps |
| 03 | `03-MODULES.md` | 16 modules, dependencies |
| 04 | `04-USER-ROLES-PERMISSIONS.md` | 5 roles, permission matrix |
| 05 | `05-USER-WORKFLOWS.md` | Order-to-payment, shift, etc. |
| 06 | `06-SCREEN-INVENTORY.md` | All 18 routes + non-routed screens |
| 07 | `07-IPC-API-REFERENCE.md` | 87 IPC methods reference |
| 08 | `08-DATABASE-SCHEMA.md` | 19 tables, migrations, seed data |
| 09 | `09-BILLING-AND-PAYMENT-RULES.md` | Bill generation, payment, tax calc |
| 10 | `10-TAX-AND-GST-RULES.md` | GST and excise rules |
| 11 | `11-EXCISE-RULES.md` | FLR 1/A, FLR-4, TP |
| 12 | `12-KHATA-RULES.md` | Customer credit rules |
| 13 | `13-INVENTORY-AND-STOCK-RULES.md` | Liquor/food inventory |
| 14 | `14-PURCHASES-AND-SUPPLIERS.md` | Purchases and TP |
| 15 | `15-REPORTS-AND-EXPORTS.md` | Reports and analytics |
| 16 | `16-SHIFTS-AND-CASH-RECONCILIATION.md` | Shifts and cash |
| 17 | `17-SETTINGS-REFERENCE.md` | All settings keys |
| 18 | `18-BACKUP-AND-RESTORE.md` | Backup/restore |
| 19 | `19-LICENSING-AND-ACTIVATION.md` | License and trial |
| 20 | `20-PRINTING-AND-RECEIPTS.md` | Thermal printing |
| 21 | `21-LOCALIZATION.md` | English + Marathi |
| 22 | `22-ARCHITECTURE-AND-TECH-STACK.md` | Technical architecture |
| 23 | `23-SECURITY-ANALYSIS.md` | Security findings |
| 24 | `24-DEPLOYMENT-AND-INSTALLATION.md` | Install/upgrade |
| 25 | `25-GAP-ANALYSIS-AND-MISSING-FEATURES.md` | What's not supported |
| 26 | `26-PRODUCT-STRENGTHS.md` | Verified strengths |
| 27 | `27-TARGET-CUSTOMERS-AND-MARKET.md` | Personas and market |
| 28 | `28-CUSTOMER-PAIN-POINTS-AND-USE-CASES.md` | Pain points and flows |
| 29 | `29-MARKETING-CLAIMS-AND-MESSAGING.md` | Approved/avoided claims |
| 30 | `30-FEATURE-BENEFIT-MAPPING.md` | Feature → benefit matrix |
| 31 | `31-COMPETITIVE-COMPARISON.md` | Competitive positioning |
| 32 | `32-GLOSSARY.md` | Term definitions |
| 33 | `33-DEMO-FLOWS.md` | 7 demo scripts |
| 34 | `34-SEO-AND-CONTENT-SITEMAP.md` | Website and SEO plan |
| **35** | `35-MASTER-PRODUCT-KNOWLEDGE.md` | This document |

---

## 14. Confidence summary

| Category | Confidence |
|---|---|
| Product identity and commercial terms | High |
| Feature inventory | High |
| Architecture and tech stack | High |
| Database schema and migrations | High |
| Billing/tax/excise rules | High |
| IPC API | High |
| Security findings | High |
| Gaps and limitations | High |
| Personas and use cases | High |
| Marketing claims (verified) | High |
| Market sizing / competitor data | Medium-Low (estimates) |

---

## 15. How to use this knowledge base

### For marketing team
1. Start with `29-MARKETING-CLAIMS-AND-MESSAGING.md` for approved claims
2. Use `30-FEATURE-BENEFIT-MAPPING.md` for website copy
3. Use `34-SEO-AND-CONTENT-SITEMAP.md` for site structure
4. Use `33-DEMO-FLOWS.md` for sales demos
5. Reference `25-GAP-ANALYSIS-AND-MISSING-FEATURES.md` to avoid unsupported claims

### For sales team
1. Use `27-TARGET-CUSTOMERS-AND-MARKET.md` for personas
2. Use `28-CUSTOMER-PAIN-POINTS-AND-USE-CASES.md` for objection handling
3. Use `31-COMPETITIVE-COMPARISON.md` for battle cards
4. Use `33-DEMO-FLOWS.md` for structured demos

### For product team
1. Use `25-GAP-ANALYSIS-AND-MISSING-FEATURES.md` for roadmap inputs
2. Use `23-SECURITY-ANALYSIS.md` for security backlog
3. Use `08-DATABASE-SCHEMA.md` for schema understanding

### For documentation team
1. Use `01-PRODUCT-OVERVIEW.md` through `24-DEPLOYMENT-AND-INSTALLATION.md` for user guide material
2. Use `32-GLOSSARY.md` for terminology

### For QA team
1. Use `05-USER-WORKFLOWS.md` for test scenarios
2. Use `02-COMPLETE-FEATURE-INVENTORY.md` for test coverage
3. Use `25-GAP-ANALYSIS-AND-MISSING-FEATURES.md` to know what's out of scope

---

## 16. Final note on source precedence

**Source precedence (highest to lowest):**
1. Running source code (`electron/ipc/*.js`, `src/screens/*.jsx`, `database/schema.js`)
2. Source code comments and logs
3. `package.json` and build config
4. `ADMIN_GUIDE.md` and `INSTALLATION_GUIDE.md` (verified against code)
5. `QUICK_START_GUIDE.md` and `USER_GUIDE.md` (treat as potentially stale)
6. Inferred behavior from UI patterns
7. This knowledge base itself (should be re-verified if source changes)

---

## 17. Change log

| Date | Change | Source of change |
|---|---|---|
| 2026-08-14 | Initial creation of 35-product-discovery knowledge base | Repository-wide audit |

---

**END OF MASTER PRODUCT KNOWLEDGE**
