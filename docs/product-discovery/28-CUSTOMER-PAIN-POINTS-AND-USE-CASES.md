# 28 — Customer Pain Points & Use Cases

**Confidence:** High (derived from verified features and gaps)

---

## 1. Pain points of the target customer

### Before HotelBarDost (manual / paper / Excel)

| # | Pain Point | Business Impact | Who feels it |
|---|---|---|---|
| P1 | Manual bill calculation | Billing errors, under/overcharging, customer disputes | Owner, cashier |
| P2 | Manual peg-to-bottle math | Incorrect liquor stock, shrinkage | Owner, bar manager |
| P3 | Hand-written excise registers | Days of manual work each month, risk of errors | Owner, manager |
| P4 | No real-time table status | Double-seating, lost tables, slow table turns | Manager, cashier |
| P5 | Cash register reconciliation | End-of-day cash mismatches, finger-pointing | Owner, manager |
| P6 | Khata tracking in notebooks | Lost entries, uncollected credit, customer disputes | Owner, cashier |
| P7 | No inventory alerts | Running out of popular items during service | Manager |
| P8 | No purchase tracking | Stock inflows unclear, excise mismatch | Owner, manager |
| P9 | Manual GST calculation | Tax errors, potential compliance issues | Owner |
| P10 | Staff access control | Too much or too little access for staff | Owner |
| P11 | Data loss risk | No backups, hard disk crash = total data loss | Owner |

### After HotelBarDost

| # | Pain Point | HotelBarDost Solution |
|---|---|---|
| P1 | Manual bill calculation | Auto bill with itemized totals, GST, discount |
| P2 | Manual peg-to-bottle math | Auto bottle-to-peg deduction on billing |
| P3 | Hand-written excise registers | One-click FLR 1/A + FLR-4 PDF export |
| P4 | No real-time table status | Color-coded table grid (available/occupied/billing/reserved) |
| P5 | Cash register reconciliation | Shift open/close with expected vs actual cash |
| P6 | Khata tracking in notebooks | In-app Khata ledger with partial collection |
| P7 | No inventory alerts | Low/critical stock badges and dashboard alerts |
| P8 | No purchase tracking | Purchase entry with TP tracking |
| P9 | Manual GST calculation | Food/liquor GST split, automatic calculation |
| P10 | Staff access control | 5 fixed roles with sidebar/route restrictions |
| P11 | Data loss risk | Dual-location backups + auto-backup + restore |

---

## 2. Primary use cases

### UC1: Tableside billing during dinner rush

**Actor:** Cashier
**Trigger:** Customer sits at table, orders food + drinks
**Steps:**
1. Cashier opens Tables & POS screen
2. Taps table T-05
3. Taps "Chicken Fry" (starter) and "2 × 90ml Whisky" from menu grid
4. Cart auto-creates order, table turns occupied
5. Cashier taps "Generate Bill"
6. System calculates food ₹400, liquor ₹600, GST 5%, excise 28%, total ₹1,393
7. Cashier taps "Cash" — payment completes, table becomes available
8. Receipt auto-prints

**Value:** Fast, accurate billing; no manual math; no double billing.

### UC2: Excise monthly submission

**Actor:** Manager / Owner
**Trigger:** Monthly excise return due
**Steps:**
1. Owner opens Excise Register
2. Selects last month
3. Clicks "Export PDF (FLR-4)"
4. Saves PDF to Downloads
5. Prints or emails PDF to excise consultant

**Value:** Reduces 1-2 days of manual register prep to 2 minutes.

### UC3: End-of-day cash reconciliation

**Actor:** Manager
**Trigger:** Closing time
**Steps:**
1. Manager clicks "Close Shift" in TopBar
2. System shows expected cash = opening ₹5,000 + cash sales ₹25,000 = ₹30,000
3. Manager counts actual cash ₹30,150
4. Variance = +₹150
5. Adds notes, confirms close
6. Auto-backup created

**Value:** Identifies cash discrepancies immediately; backs up data.

### UC4: Liquor stock replenishment

**Actor:** Manager
**Trigger:** Low stock alert on dashboard
**Steps:**
1. Manager sees "Kingfisher — Low Stock" on dashboard
2. Opens Bar Stock
3. Confirms counter stock is 3 bottles, min is 10
4. Clicks "Issue to Counter" for 10 bottles from store
5. Counter stock increases to 13
6. Receives delivery from supplier next day, creates purchase with 24 bottles
7. Confirms purchase, current stock increases

**Value:** Prevents stock-outs during service; tracks stock movements.

### UC5: Khata collection from regular customer

**Actor:** Cashier
**Trigger:** Customer asks to clear pending Khata
**Steps:**
1. Cashier opens Khata screen
2. Searches customer "Suresh"
3. Sees 2 pending bills: ₹1,200 and ₹2,500
4. Taps collect on first bill, full payment via UPI
5. Taps collect on second bill, partial ₹1,000 via cash
6. Second bill balance reduced to ₹1,500

**Value:** Tracks credit without notebooks; partial payments handled.

### UC6: Monthly sales review

**Actor:** Owner
**Trigger:** Month-end business review
**Steps:**
1. Owner opens Reports → Sales
2. Sets date range to last month
3. Reviews: total revenue, bill count, average bill, top products, category revenue
4. Exports sales CSV
5. Opens Reports → End of Day
6. Reviews daily trends and shift summaries

**Value:** Data-driven decisions on menu, pricing, and staffing.

---

## 3. Aspirational use cases (currently not fully supported)

| # | Aspirational Use Case | Gap |
|---|---|---|
| A1 | Live KOT display in kitchen | KOT not integrated into billing flow |
| A2 | Tableside order taking on tablet | No mobile/tablet app |
| A3 | Multi-counter billing | Single-terminal only |
| A4 | Online order integration (Zomato/Swiggy) | No network/cloud integration |
| A5 | Customer loyalty program | No customer master |
| A6 | SMS Khata reminders | No SMS integration |
| A7 | Split bill among friends | No split bill feature |
| A8 | Refund for returned food | No refund handler |
| A9 | Inventory auto-consumption from recipes | No recipe tracking |
| A10 | Cloud report access from home | No cloud sync |

---

## 4. Decision criteria for buyers

| Criteria | How HotelBarDost scores |
|---|---|
| Indian tax/excise fit | Strong |
| Ease of setup | Strong (6-step wizard) |
| Price | Strong (₹4,000/year, no subscription) |
| Offline reliability | Strong |
| Data safety | Strong (triple backups) |
| Role-based access | Strong |
| Kitchen/bar integration | Weak (history view only) |
| Multi-terminal | Not supported |
| Cloud/mobile | Not supported |
| Reports | Strong (sales, EOD, excise) |
| Support | Strong (phone/WhatsApp) |

---

## 5. Marketing hook pain-solution pairs

| Pain (Problem) | Solution (Feature/Benefit) |
|---|---|
| "Excise register takes me 2 days every month" | "FLR 1/A and FLR-4 in one click — PDF ready for submission" |
| "I never know my actual liquor stock" | "Peg-to-bottle deduction — every sale updates stock" |
| "Cash never matches at closing" | "Shift reconciliation with expected vs actual cash" |
| "My Khata notebook is a mess" | "Customer credit ledger with one-click collection" |
| "GST errors on bills" | "Automatic food/liquor tax split" |
| "No internet at my bar" | "Works 100% offline — no internet needed" |
| "Data lost when my PC crashed last time" | "Triple backups + auto-restore" |
| "Staff see everything" | "Owner/manager/cashier/kitchen/bar roles" |

---

## Confidence

| Finding | Confidence |
|---|---|
| 11 pre-HotelBarDost pain points | High (inferred from features) |
| 6 primary use cases | High |
| 10 aspirational use cases | High (from gap analysis) |
| Buyer decision criteria | High (inferred from product) |
