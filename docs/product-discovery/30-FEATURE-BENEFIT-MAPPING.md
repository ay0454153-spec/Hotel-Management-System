# 30 — Feature-to-Benefit Mapping

**Confidence:** High (every feature and benefit verified against source)

> Source: `02-COMPLETE-FEATURE-INVENTORY.md`, `26-PRODUCT-STRENGTHS.md`, `28-CUSTOMER-PAIN-POINTS-AND-USE-CASES.md`

---

## 1. Mapping by module

### POS & Billing

| Feature | Capability | Customer Benefit | Marketing Message |
|---|---|---|---|
| Table grid with status colors | Visual table status | No double-seating, faster table turns | "See every table at a glance" |
| 150ms debounce auto-order | Cart auto-creates order | Faster billing during rush | "Billing keeps up with your rush" |
| Food/liquor subtotal split | Automatic tax separation | Correct GST and excise on every bill | "Taxes done right, every time" |
| Auto bill number | BILL-0001 format | Professional, traceable receipts | "Professional bills in one click" |
| 4 payment methods | Cash, UPI, Card, Khata | Accept every customer's preferred payment | "Every way your customers pay" |
| Auto-print receipt | Configurable silent print | Faster service, fewer manual steps | "Receipt prints automatically" |
| Hold/resume orders | Pause and resume carts | Handle interruptions without losing orders | "Pause a bill, serve another" |

### Liquor & Stock

| Feature | Capability | Customer Benefit | Marketing Message |
|---|---|---|---|
| Peg-size billing | 30-2000 ml pegs | Match Indian peg conventions | "Indian pegs, not foreign measures" |
| Bottle-to-peg deduction | Auto stock math | Accurate liquor inventory | "Every peg deducts the right bottle fraction" |
| Counter vs store stock | Working vs reserve stock | Bar counter never runs dry | "Counter stock tracked separately" |
| Commission pricing | Fixed or percent margin | Price pegs profitably | "Set your margin once, price forever" |
| Live peg price preview | 30/60/90/180 ml preview | See prices before billing | "Know your peg price before you sell" |
| Low/critical stock badges | Health indicators | Prevent stock-outs | "Never run out during service" |

### Tax & Excise

| Feature | Capability | Customer Benefit | Marketing Message |
|---|---|---|---|
| Food GST % | Configurable tax rate | Match local GST | "Food GST as per your rules" |
| Liquor excise % | Configurable tax rate | Match local excise | "Liquor excise handled separately" |
| FLR 1/A daily | Daily excise register | Prepare daily compliance fast | "Daily excise in one click" |
| FLR-4 monthly | Monthly excise statement | Submit monthly returns faster | "Monthly FLR-4, ready in seconds" |
| TP tracking | Transport Permit on purchases | Audit trail for liquor procurement | "TP numbers tracked for every purchase" |
| PDF export | printToPDF | Share/submit registers easily | "PDF ready for your excise officer" |

### Khata

| Feature | Capability | Customer Benefit | Marketing Message |
|---|---|---|---|
| Credit billing | Bill on customer name | Serve regulars on credit | "Credit billing for trusted customers" |
| Partial collection | Pay part now, part later | Flexible collections | "Collect full or partial — your choice" |
| Customer summary | Per-customer outstanding | Track who owes what | "Know your Khata in seconds" |

### Shifts

| Feature | Capability | Customer Benefit | Marketing Message |
|---|---|---|---|
| Open/close shift | Shift boundaries | Account for cash per shift | "Close every shift cleanly" |
| Expected cash calc | Opening + cash sales | Reconcile without spreadsheets | "Expected cash calculated for you" |
| Variance | Actual vs expected | Spot discrepancies | "Variance flagged automatically" |
| Auto-backup | Backup on shift close | Data safety without thinking | "Your data backs up when you close" |

### Reports

| Feature | Capability | Customer Benefit | Marketing Message |
|---|---|---|---|
| Dashboard KPIs | Today sales, orders, etc. | Instant business status | "Your business at a glance" |
| Daily revenue chart | 7-day trend | Spot revenue patterns | "See your week in one chart" |
| Top items | Best-selling products | Optimize menu and stock | "Know what's selling" |
| EOD report | Daily summary with comparisons | Review each day quickly | "End every day with insight" |
| CSV export | Excel-compatible export | Share data with accountant | "Export to Excel in one click" |

### Users & Security

| Feature | Capability | Customer Benefit | Marketing Message |
|---|---|---|---|
| 5 roles | Owner/manager/cashier/kitchen/bar | Right access for right staff | "Give each staff only what they need" |
| PIN login | 4-digit fast login | Cashiers don't type long passwords | "One-tap PIN login for cashiers" |
| Idle lock | Auto lock after 15 min | Prevent unauthorized access | "Locks automatically when idle" |

### Backup

| Feature | Capability | Customer Benefit | Marketing Message |
|---|---|---|---|
| Dual backups | userData + Documents | Data survives even PC crash | "Two backups, two locations" |
| Auto-backup | Daily + shift + version | Set-and-forget protection | "Backups happen automatically" |
| Restore | File-based restore | Recover from disaster | "Restore from backup in minutes" |
| Corruption recovery | Auto-restore on start | Survive database corruption | "Even corrupted data can be recovered" |

---

## 2. Capability-to-outcome mapping

| Capability | Operational Outcome | Business Outcome |
|---|---|---|
| Auto bill generation | Faster order-to-payment | More tables served per hour |
| Peg-to-bottle deduction | Accurate liquor stock | Reduced shrinkage, fewer stock-outs |
| Excise PDF export | Hours saved on compliance | Lower admin cost, fewer errors |
| Shift reconciliation | Daily cash accuracy | Less cash leakage |
| Khata tracking | Credit visibility | Better collections, fewer bad debts |
| Low stock alerts | Proactive ordering | No lost sales from stock-outs |
| Role-based access | Staff accountability | Reduced unauthorized actions |
| Auto-backup | Data protection | Business continuity |

---

## 3. Messaging hierarchy

### For website homepage
**Feature cluster:** Offline POS + excise + Khata + liquor stock
**Benefit:** Run an Indian bar/restaurant without internet, admin, or stock stress
**Headline:** "The offline POS made for Indian bars & restaurants"

### For features page
**Feature cluster:** Billing, stock, excise, reports
**Benefit:** Save time and reduce errors across operations
**Headline:** "Everything from order to excise, in one screen"

### For pricing page
**Feature cluster:** Perpetual license + ₹4,000/year maintenance
**Benefit:** Predictable cost, no per-bill fees
**Headline:** "₹4,000/year. No hidden fees."

### For sales deck
**Feature cluster:** 2-day trial, phone support, easy setup
**Benefit:** Try before you buy, with local help
**Headline:** "Ready in 10 minutes. Call us for a 2-day trial."

---

## 4. Feature-Benefit-Proof matrix (top 10)

| # | Feature | Benefit | Proof (in-app or code) |
|---|---|---|---|
| 1 | FLR 1/A + FLR-4 PDF | Save hours on excise | `excise.js:602-727` |
| 2 | Peg-to-bottle deduction | Accurate liquor stock | `billing.js:183-242` |
| 3 | Shift cash reconciliation | Daily cash accuracy | `shifts.js:60-111` |
| 4 | Khata partial collection | Flexible credit | `billing.js:1135-1306` |
| 5 | Dual auto-backup | Data safety | `backup.js:23-84` |
| 6 | Food/liquor tax split | Correct GST | `TablesPOS.jsx:866-873` |
| 7 | 5 user roles | Staff control | `schema.js:20`, `Sidebar.jsx:76` |
| 8 | Offline operation | No internet needed | No network code in repo |
| 9 | 90+ liquor brands | Fast setup | `db.js:258-335` |
| 10 | 2-day trial | Try before buy | `license.js:8` |

---

## 5. What NOT to map (avoided claims)

| Feature that does NOT exist | Avoid this benefit claim |
|---|---|
| No live KOT | "Faster kitchen communication with live KOT" |
| No multi-terminal | "Manage multiple counters" |
| No cloud | "Access from anywhere" |
| No mobile app | "Take orders on your phone" |
| No refunds | "Easy returns and refunds" |
| No split bill | "Split bills among customers" |
| No online ordering | "Zomato/Swiggy integration" |
| No auto-update | "Automatic software updates" |

---

## Confidence

| Mapping | Confidence |
|---|---|
| Feature-to-benefit (verified) | High |
| Capability-to-outcome | High |
| Messaging hierarchy | Medium (creative) |
| Top 10 proof points | High |
