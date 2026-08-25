# 33 — Demo Flows

**Confidence:** High (each flow verified against source)

> Source: `src/screens/TablesPOS.jsx`, `electron/ipc/billing.js`, `src/screens/Khata.jsx`, `src/screens/Reports.jsx`, `src/screens/ExciseRegister.jsx`, `src/components/TopBar.jsx`

---

## 1. Demo flow philosophy

Demo flows should be **short (3-5 minutes each)**, **end-to-end**, and **show business value**, not just features. Use real or realistic data.

---

## 2. Flow 1: The "5-Second Bill" (POS basics)

**Audience:** Owner, manager, cashier
**Time:** 3 minutes
**Goal:** Show speed and simplicity

### Steps
1. **Open Tables & POS**
   - Show table grid (available/occupied/billing/reserved)
   - "This is your entire restaurant in one view"

2. **Select Table T-05**
   - "A customer sits at T-05"
   - Click table → cart panel opens

3. **Add 2 items**
   - Click "Chicken Fry" from Starters
   - Click "90ml Signature" from Liquor
   - "The system automatically creates an order and turns the table red"

4. **Generate bill**
   - Click "Generate Bill"
   - "Watch: bill number created, tax split, grand total calculated"
   - Point out: food subtotal, liquor subtotal, food GST, liquor excise

5. **Take payment**
   - Click "Cash"
   - "Payment done. Table is free for the next customer."

6. **Show receipt**
   - If printer connected, receipt prints automatically
   - Show preview: "Customer gets a clean, professional bill"

**Talking points**
- "No manual math. No GST errors. Just tap, bill, pay."
- "Liquor stock deducted automatically."

---

## 3. Flow 2: The "2-Minute Excise Register" (compliance)

**Audience:** Owner, manager
**Time:** 2 minutes
**Goal:** Show compliance time savings

### Steps
1. **Open Excise Register**
   - "End of month — excise officer wants FLR 1/A"

2. **Select yesterday's date**
   - "This is your daily register"

3. **Show brand-wise table**
   - Opening stock, purchased, sold, closing stock
   - Purchase details with TP number
   - Sales by peg size

4. **Export PDF**
   - Click "Export PDF"
   - Save to Downloads
   - Open PDF
   - "Ready to submit. What used to take hours now takes seconds."

5. **Show monthly FLR-4**
   - Switch to monthly view
   - Export monthly PDF

**Talking points**
- "FLR 1/A and FLR-4 in one click."
- "Transport Permits tracked automatically with every purchase."
- "Print or PDF — your choice."

---

## 4. Flow 3: The "End of Day" (control)

**Audience:** Owner, manager
**Time:** 2 minutes
**Goal:** Show cash and operational control

### Steps
1. **Open Reports → End of Day**
   - "Let's see how today went"

2. **Show summary cards**
   - Bills, food sales, liquor sales, grand total, discount

3. **Show vs yesterday**
   - "Compared to yesterday — we are up 15%"

4. **Show payment breakdown**
   - Cash, UPI, Card, Khata split

5. **Show top items and hourly breakdown**
   - "This is what's selling and when"

6. **Show table performance**
   - "This table generated the most revenue today"

7. **Click "Share as Text"**
   - Copy to clipboard
   - "Send this to your partner or accountant on WhatsApp"

**Talking points**
- "Close every day with clarity."
- "No more end-of-day calculator."

---

## 5. Flow 4: The "Khata Collection" (trust)

**Audience:** Owner, manager, cashier
**Time:** 2 minutes
**Goal:** Show credit management

### Steps
1. **Open Tables & POS**
   - Bill table T-03
   - Add items
   - At payment, choose "Khata"
   - Enter customer name "Suresh"
   - Complete

2. **Open Khata screen**
   - "Suresh has 2 pending bills"

3. **Show customer summary**
   - Total pending, oldest bill

4. **Collect partial payment**
   - Click collect on one bill
   - Enter partial amount ₹1,000
   - Select "Cash" method
   - Confirm

5. **Show updated balance**
   - "Bill balance reduced. Customer can clear rest later."

6. **Show recently collected**
   - "Track all collections in one place."

**Talking points**
- "Khata for trusted customers — tracked, not forgotten."
- "Partial collection built in."

---

## 6. Flow 5: The "Shift Close" (cash safety)

**Audience:** Owner, manager
**Time:** 2 minutes
**Goal:** Show cash reconciliation

### Steps
1. **Open TopBar**
   - "Manager starts a shift with ₹5,000 cash"
   - Click "Open Shift"
   - Enter opening cash

2. **Do 2-3 bills**
   - Quickly bill 2 tables with cash

3. **Click "Close Shift"**
   - Show shift summary

4. **Show expected cash**
   - "System says you should have ₹8,500"

5. **Enter actual cash**
   - Type ₹8,500
   - Variance = 0

6. **Add notes and close**
   - "Backup created automatically. Day closed."

**Talking points**
- "No more cash mismatches."
- "Expected cash calculated from bills."

---

## 7. Flow 6: The "Backup & Recovery" (data safety)

**Audience:** Owner
**Time:** 1 minute
**Goal:** Show data protection

### Steps
1. **Open Backup**
   - Show DB info (path, size)

2. **Click "Create Backup"**
   - "Backup saved in 2 places automatically"

3. **Show backup list**
   - "Every backup is validated for corruption"

4. **Mention auto-backup**
   - "Daily, before every update, and every shift close"

**Talking points**
- "Your data is safer than in most cloud apps."
- "Two local copies plus corruption recovery."

---

## 8. Flow 7: The "Setup Wizard" (ease)

**Audience:** Prospective buyer, new user
**Time:** 3 minutes
**Goal:** Show quick onboarding

### Steps
1. **Launch app (fresh install or demo environment)**
   - Welcome screen

2. **Step through setup wizard**
   - Restaurant name, address, GSTIN
   - Owner account
   - 4-digit PIN
   - Tax rates (food 5%, liquor 28%)

3. **Complete setup**
   - "10 tables, 19 menu items, and 90+ liquor brands loaded"

4. **Show dashboard**
   - "Ready to take your first order in under 10 minutes."

**Talking points**
- "From install to first bill in 10 minutes."
- "No spreadsheets to import. No consultants needed."

---

## 9. Demo environment recommendations

### Data to seed before demos
- 10 tables (T-01 to T-10)
- 8 starters, 11 main courses, 6+ liquor brands
- 2-3 sample paid bills from "yesterday"
- 1 sample Khata customer (Suresh) with 2 pending bills
- 1 open shift from today
- 1 closed shift from yesterday
- 2-3 purchases with TP numbers

### Printer for demos
- Connect a thermal printer or use PDF preview
- If no printer: show receipt preview screen

### Screen setup
- Use 1920×1080 display
- Maximize window
- Turn off idle lock for demo

### Avoid during demos
- Showing kitchen/bar order history and calling it "live KOT"
- Claiming multi-terminal support
- Claiming cloud/remote access
- Showing Settings unless necessary

---

## 10. Demo follow-up

After demo, provide:
1. 2-day trial installation
2. Support contact card: HotelBarDost, 8421470722
3. Quick Start Guide
4. Pricing sheet (₹4,000/year maintenance)

---

## Confidence

| Demo flow | Confidence |
|---|---|
| All steps verified against source | High |
| Talking points accurate | High |
| Demo data suggestions | Medium (recommendations) |
