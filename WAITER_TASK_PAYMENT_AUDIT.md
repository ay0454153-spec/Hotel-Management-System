# Waiter Task Assignment & Payment Tracking Audit

**Date:** 2026-11-03  
**Client Request:** End-to-end waiter task assignment, waiter-wise payment tracking, waiter table-wise payment display, and waiter operation restrictions.

---

## Executive Summary

The system has a **waiter role** and a **mobile waiter PWA** with proper permissions enforced. However, it lacks the specific features the client needs:

1. ❌ **No task assignment system** - Cannot assign specific tasks to waiters
2. ❌ **No waiter-wise payment tracking** - Orders track `user_id` but no dedicated waiter payment reports
3. ❌ **No waiter-wise table payment display** - No reports showing which waiter handled which table's payments
4. ✅ **Waiter role permissions ARE properly enforced** - Waiters CANNOT bill (operations.js confirms this)

---

## What Exists Today

### 1. User/Role System

**Schema (database/schema.js):**
```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  pin TEXT,
  role TEXT NOT NULL DEFAULT 'cashier' CHECK(role IN ('owner','manager','cashier','kitchen','bar','waiter')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

**Users.jsx (src/screens/Users.jsx):**
- Role list includes: `owner, manager, cashier, kitchen, bar, waiter`
- Role description for waiter: "Table orders via phone/PWA — no billing"
- Permission matrix shows:
  - POS Billing: ❌ for waiter (CORRECT - matches description)
  - Table Management: ✅ for waiter
  - Waiter PWA: ✅ for waiter
  - Reports: ❌ for waiter
  - Settings: ❌ for waiter

**IPC (electron/ipc/users.js):**
- `users:add` - creates users with waiter role allowed
- `users:update` - updates users
- `users:toggleActive` - activates/deactivates users
- `users:resetPassword` - resets password

### 2. Mobile Waiter PWA

**Location:** `public/mobile/app.js`

**Features:**
- LAN transport to host PC (port 4077)
- PIN/password login
- Table grid view
- Order placement
- Send to kitchen/bar
- Request bill
- Device registry (`lan_devices` table)
- Offline queue for failed sends

**Limitations:**
- English-only (no Marathi/Hindi)
- HTTP only (no HTTPS - service worker doesn't register on real phones)
- No task assignment UI
- No payment tracking UI

### 3. Order Tracking

**Schema (database/schema.js):**
```sql
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- Tracks who created the order
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','held','billed','paid','cancelled')),
  order_type TEXT NOT NULL DEFAULT 'dine_in' CHECK(order_type IN ('dine_in','takeaway','delivery')),
  -- ... other fields
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

**What this gives:**
- `orders.user_id` tracks which user (waiter) created the order
- Can query orders by waiter
- Can calculate waiter-wise sales

**What's missing:**
- No dedicated waiter payment reports
- No table-wise waiter assignment display
- No waiter task assignment

### 4. Staff & Salary System (Expenses Module)

**Schema (from expenses migrations v67-v69):**
```sql
CREATE TABLE staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role_label TEXT DEFAULT '',               -- Cook / Waiter / Cleaner / Driver…
  phone TEXT DEFAULT '',
  joined_on TEXT DEFAULT '',
  pay_type TEXT DEFAULT 'monthly' CHECK(pay_type IN ('monthly','daily')),
  monthly_salary REAL DEFAULT 0,
  daily_rate REAL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- FUTURE waiter-app link
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT
);

CREATE TABLE staff_attendance (
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  att_date TEXT NOT NULL,
  UNIQUE(staff_id, att_date)
);

CREATE TABLE expenses (
  -- ... existing fields
  staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  -- ...
);
```

**What this gives:**
- Staff records separate from login users
- Salary tracking (monthly/daily)
- Attendance tracking
- Expense linking to staff (salary payments, advances)

**What's missing:**
- No link between `staff` and `orders` (waiter performance tracking)
- No waiter task assignment in staff system
- `user_id` field exists but not used for waiter-app link yet

---

## What the Client Needs (Gap Analysis)

### 1. Task Assignment System

**Requirement:** Assign tasks to waiters (e.g., "Serve table 5", "Take order for table 3")

**Current State:** ❌ Does not exist

**What's Needed:**
- New table: `waiter_tasks`
  ```sql
  CREATE TABLE waiter_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    waiter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
    task_type TEXT NOT NULL CHECK(task_type IN ('serve','take_order','clear_table','deliver_food','deliver_drinks','other')),
    description TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','in_progress','completed','cancelled')),
    assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    assigned_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    completed_at TEXT,
    notes TEXT DEFAULT ''
  );
  ```
- IPC handlers: `waiterTasks:*` (assign, list, update, complete)
- UI: Task assignment screen (desktop), Task view screen (mobile PWA)
- Reports: Task completion by waiter

### 2. Waiter-wise Payment Tracking

**Requirement:** Track which waiter handled which payments, show waiter-wise payment reports

**Current State:** ⚠️ Partial - `orders.user_id` tracks order creator, but no payment-specific tracking

**What's Needed:**
- Add `served_by` field to `orders` (who served the table)
- Add `collected_by` field to `payments` (who collected payment - already exists as `collected_by`)
- New report: Waiter-wise payment summary
  - Total sales by waiter
  - Total payments collected by waiter
  - Average order value by waiter
  - Tables served by waiter
- IPC handler: `reports:waiterPayments(start, end, waiterId)`
- UI: Waiter Performance report in Reports screen

### 3. Waiter Table-wise Payment Display

**Requirement:** Show which waiter handled which table's payments

**Current State:** ❌ Does not exist

**What's Needed:**
- Extend `tables:getAll` to return current assigned waiter
- Add `current_waiter_id` field to `tables` (optional - or derive from active orders)
- UI enhancement: Table grid shows waiter name/initial
- Report: Table-wise waiter assignment history

### 4. Waiter Operation Restrictions

**Requirement:** Restrict waiter operations (no billing, no settings, etc.)

**Current State:** ✅ **Already correctly enforced**

**Evidence from operations.js:**
- `billing:generateBill` - roles: OMC (owner, manager, cashier) - waiter NOT included
- `billing:completePayment` - roles: OMC (owner, manager, cashier) - waiter NOT included
- `billing:cancelBill` - roles: OMC - waiter NOT included
- `billing:voidBill` - roles: OWNER - waiter NOT included

**Waiter capabilities (WSTAFF role set):**
- ✅ Can: create orders, replace items, send KOT/BOT, request bill, hold/unhold orders, cancel orders, view tables
- ❌ Cannot: generate bills, complete payments, cancel bills, void bills, transfer tables, access settings, access reports

**Evidence from Users.jsx permission matrix:**
- POS Billing: ❌ for waiter (correct)
- Table Management: ✅ for waiter
- Waiter PWA: ✅ for waiter
- Reports: ❌ for waiter
- Settings: ❌ for waiter

**Conclusion:** No changes needed - permissions are properly enforced

---

## Recommended Implementation Plan

### Phase 1: Waiter-wise Payment Tracking (2-3 days)

1. Add migration:
   ```sql
   ALTER TABLE orders ADD COLUMN served_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
   ```
2. Update `orders:create` and `orders:replaceItems` to accept/set `served_by`
3. Update mobile PWA to send current user as `served_by` instead of current waiter
4. Create IPC handler `reports:waiterPayments(start, end, waiterId)`
5. Add Waiter Performance panel to Reports screen
6. Test: Create orders as different waiters, verify report shows correct data

### Phase 2: Table-wise Waiter Display (1-2 days)

1. Add migration:
   ```sql
   ALTER TABLE tables ADD COLUMN current_waiter_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
   ```
2. Update `tables:getAll` to return `current_waiter_id` and waiter name
3. Update Table grid UI to show waiter name/initial on table tile
4. Add waiter assignment to table context menu (desktop)
5. Test: Assign waiter to table, verify display

### Phase 3: Task Assignment System (3-4 days)

1. Create `waiter_tasks` table migration
2. Create IPC handlers:
   - `waiterTasks:assign(task)` - assign task to user
   - `waiterTasks:list(userId, status)` - list tasks
   - `waiterTasks:update(taskId, data)` - update task
   - `waiterTasks:complete(taskId)` - mark complete
3. Create desktop UI: Task Assignment screen
4. Create mobile PWA UI: My Tasks screen
5. Add Task Completion report
6. Test: Assign task, verify mobile shows task, complete task, verify report

### Phase 4: Staff-User Link (1 day)

1. Update staff add/edit UI to allow linking to user account
2. Update mobile PWA login to use linked user's PIN
3. Update waiter performance report to use staff salary data
4. Test: Link staff to user, verify mobile login works, verify report shows salary

---

## Migration Sequence

All migrations must be numbered above the highest live schema version (currently v90 on sarovar):

- v91: Add `orders.served_by`
- v92: Add `tables.current_waiter_id`
- v93: Create `waiter_tasks` table
- v94: Add indexes for waiter queries

---

## Open Questions for Client

1. **Task types:** What specific task types do you need? (serve, take_order, clear_table, deliver_food, deliver_drinks, other?)
2. **Task assignment:** Who assigns tasks? (Manager only? Owner too?)
3. **Waiter-table relationship:** Is one waiter assigned to one table at a time, or can a waiter handle multiple tables?
4. **Payment collection:** Should waiters be allowed to collect payments (cash) even if they can't generate bills?
5. **Reports:** What specific waiter reports do you need? (Sales by waiter, tables served, task completion, tips?)
6. **Staff linkage:** Should every waiter have a staff record for salary tracking, or is that optional?

---

## Risk Assessment

| Risk | Severity | Mitigation |
|------|----------|------------|
| Task assignment adds complexity | Medium | Keep simple V1, expand later based on feedback |
| Performance impact of waiter queries | Low | Add indexes, keep queries scoped |
| Staff-user link confusion | Low | Make optional, clear UI labels |

---

## Effort Estimate

- Phase 1 (Payment tracking): 2-3 days
- Phase 2 (Table display): 1-2 days
- Phase 3 (Task assignment): 3-4 days
- Phase 4 (Staff link): 1 day
- Testing & QA: 2 days

**Total: 9-12 days**

---

## Conclusion

The foundation exists (waiter role, mobile PWA, order tracking, proper permission enforcement), but the client's specific needs require new development:

1. **Task assignment** - New system needed
2. **Waiter-wise payment tracking** - Partial data exists (orders.user_id), needs reports and UI
3. **Table-wise waiter display** - Needs schema changes and UI
4. **Operation restrictions** - ✅ Already correctly enforced - no changes needed

Recommend starting with Phase 1 (payment tracking) as it builds on existing data, then Phase 2 (table display) for visual waiter assignment.
