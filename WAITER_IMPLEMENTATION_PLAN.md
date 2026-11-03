# Waiter Task Assignment & Payment Tracking - Production Implementation Plan

**Date:** 2026-11-03  
**Status:** Production-Ready Implementation Plan  
**Total Effort:** 9-12 days  
**Phases:** 4

---

## Phase 1: Waiter-wise Payment Tracking (2-3 days)

### Objective
Track which waiter handled which orders and provide waiter performance reports.

### 1.1 Database Migration (v91)

**File:** `database/db.js` - Add to `migrations` array

```javascript
{
  version: 91,
  description: 'Add served_by field to orders for waiter tracking',
  up: (db) => {
    if (!hasColumn(db, 'orders', 'served_by')) {
      db.run('ALTER TABLE orders ADD COLUMN served_by INTEGER REFERENCES users(id) ON DELETE SET NULL');
    }
    // Index for performance
    db.run('CREATE INDEX IF NOT EXISTS idx_orders_served_by ON orders(served_by)');
  }
}
```

**Verification:** Run `SELECT MAX(version) FROM schema_version` - should return 91 after migration.

### 1.2 Backend - Orders IPC Handler Updates

**File:** `electron/ipc/orders.js`

**Update `orders:create` handler:**
```javascript
// Add served_by parameter
const served_by = data.served_by || userId; // Default to creator if not specified
const stmt = db.prepare(`
  INSERT INTO orders (table_id, user_id, served_by, status, order_type, ledger, customer_id, customer_name, customer_phone, delivery_address, notes, revision, bill_requested_at, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'), datetime('now','localtime'))
`);
stmt.run([data.table_id, userId, served_by, data.status || 'open', data.order_type || 'dine_in', ledger, data.customer_id, data.customer_name, data.customer_phone, data.delivery_address, data.notes || '', 0, null]);
```

**Update `orders:replaceItems` handler:**
```javascript
// If served_by is provided, update it
if (data.served_by !== undefined) {
  db.run('UPDATE orders SET served_by = ? WHERE id = ?', [data.served_by, orderId]);
}
```

**File:** `electron/preload.js`
```javascript
orders: {
  create: (data) => invoke('orders:create', data), // data.served_by optional
  replaceItems: (orderId, data) => invoke('orders:replaceItems', orderId, data), // data.served_by optional
  // ... existing methods
}
```

### 1.3 Mobile PWA - Send served_by

**File:** `public/mobile/app.js`

**Find the `invoke` call in order creation and add served_by:**
```javascript
// In createOrder function
const result = await invoke('orders:create', {
  table_id: selectedTable.id,
  served_by: state.user.id, // Send current logged-in user as served_by
  // ... other fields
});
```

### 1.4 Backend - Waiter Payments Report

**File:** `electron/ipc/reports.js`

**Add new handler:**
```javascript
ipcMain.handle('reports:waiterPayments', async (event, start, end, waiterId = null) => {
  const db = getDb();
  const currency = getSettings().currency || '₹';
  
  let sql = `
    SELECT 
      u.id as waiter_id,
      u.name as waiter_name,
      COUNT(DISTINCT o.id) as order_count,
      COUNT(DISTINCT o.table_id) as tables_served,
      COALESCE(SUM(b.grand_total), 0) as total_sales,
      COALESCE(SUM(b.grand_total), 0) / NULLIF(COUNT(DISTINCT o.id), 0) as avg_order_value
    FROM orders o
    LEFT JOIN users u ON o.served_by = u.id
    LEFT JOIN bills b ON o.id = b.order_id AND b.is_voided = 0
    WHERE o.served_by IS NOT NULL
      AND o.created_at >= ? AND o.created_at <= ?
  `;
  
  const params = [start, end];
  
  if (waiterId) {
    sql += ' AND o.served_by = ?';
    params.push(waiterId);
  }
  
  sql += ' GROUP BY u.id, u.name ORDER BY total_sales DESC';
  
  const stmt = db.prepare(sql);
  const rows = stmt.getAsObject(...params);
  stmt.free();
  
  return rows;
});
```

**File:** `electron/preload.js`
```javascript
reports: {
  // ... existing
  waiterPayments: (start, end, waiterId) => invoke('reports:waiterPayments', start, end, waiterId),
}
```

**File:** `electron/ipc/operations.js`
```javascript
'reports:waiterPayments': { lan: true, roles: OMC },
```

### 1.5 Frontend - Waiter Performance Panel

**File:** `src/components/reports/panels.jsx`

**Add new panel component:**
```javascript
export function WaiterPerformancePanel({ onBack }) {
  const currency = useSettingsStore(s => s.currency())
  const [range, setRange] = useState(defaultRange())
  const [waiterFilter, setWaiterFilter] = useState(null)
  const { data, loading, error } = useReport(
    () => window.api.reports.waiterPayments(range.start, range.end, waiterFilter),
    [range, waiterFilter]
  )
  const rows = Array.isArray(data) ? data : []
  const totals = rows.reduce((a, r) => ({
    orders: a.orders + (r.order_count || 0),
    tables: a.tables + (r.tables_served || 0),
    sales: a.sales + (r.total_sales || 0),
  }), { orders: 0, tables: 0, sales: 0 })

  const doc = reportDoc({
    title: 'Waiter Performance', subtitle: 'Sales and order metrics by waiter',
    meta: [['From', fmtDate(range.start)], ['To', fmtDate(range.end)]],
    head: [{ label: 'Waiter' }, { label: 'Orders', right: true }, { label: 'Tables', right: true }, { label: 'Avg Order', right: true }, { label: 'Total Sales', right: true }],
    rows: rows.map((r) => [r.waiter_name, r.order_count, r.tables_served, fmtC(r.avg_order_value, currency), fmtC(r.total_sales, currency)]),
    foot: [['Total', totals.orders, totals.tables, '', fmtC(totals.sales, currency)]],
  })

  return (
    <ReportShell title="Waiter Performance" description="Sales and order metrics by waiter"
      onBack={onBack} loading={loading} error={error} isEmpty={rows.length === 0}
      stats={[
        { label: 'Total Sales', value: fmtC(totals.sales, currency) },
        { label: 'Total Orders', value: totals.orders },
        { label: 'Tables Served', value: totals.tables },
      ]}
      emptyText="No waiter sales in this range"
      filters={
        <div className="flex gap-2">
          <DateRangeBar start={range.start} end={range.end} onChange={setRange} />
          <Select value={waiterFilter || ''} onChange={e => setWaiterFilter(e.target.value || null)}>
            <option value="">All Waiters</option>
            {rows.map(r => <option key={r.waiter_id} value={r.waiter_id}>{r.waiter_name}</option>)}
          </Select>
        </div>
      }
      doc={doc} dateTag={`${range.start}_to_${range.end}`}>
      <ReportTable
        head={[{ label: 'Waiter' }, { label: 'Orders', right: true }, { label: 'Tables', right: true }, { label: 'Avg Order', right: true }, { label: 'Total Sales', right: true }]}
        footer={
          <tfoot>
            <tr className="border-t-2 border-gray-200 text-sm">
              <Td bold>Total</Td>
              <Td right bold>{totals.orders}</Td>
              <Td right bold>{totals.tables}</Td>
              <Td right></Td>
              <Td right bold>{fmtC(totals.sales, currency)}</Td>
            </tr>
          </tfoot>
        }>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-gray-100 last:border-0">
            <Td bold>{r.waiter_name}</Td>
            <Td right>{r.order_count}</Td>
            <Td right>{r.tables_served}</Td>
            <Td right>{fmtC(r.avg_order_value, currency)}</Td>
            <Td right bold>{fmtC(r.total_sales, currency)}</Td>
          </tr>
        ))}
      </ReportTable>
    </ReportShell>
  )
}
```

**File:** `src/screens/Reports.jsx`

**Add to report list:**
```javascript
const REPORTS = [
  // ... existing
  { key: 'waiterperformance', label: 'Waiter Performance', icon: User, group: 'Sales', panel: WaiterPerformancePanel },
]
```

### 1.6 Testing Checklist

- [ ] Create migration v91 and verify it runs on test DB
- [ ] Create order as waiter, verify served_by is set correctly
- [ ] Create orders as different waiters
- [ ] Run waiterPayments report, verify data matches
- [ ] Test waiter filter in report
- [ ] Verify report exports to PDF/CSV
- [ ] Test mobile PWA order creation sends served_by

---

## Phase 2: Table-wise Waiter Display (1-2 days)

### Objective
Show which waiter is assigned to which table on the table grid.

### 2.1 Database Migration (v92)

**File:** `database/db.js` - Add to `migrations` array

```javascript
{
  version: 92,
  description: 'Add current_waiter_id field to tables for waiter assignment',
  up: (db) => {
    if (!hasColumn(db, 'tables', 'current_waiter_id')) {
      db.run('ALTER TABLE tables ADD COLUMN current_waiter_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
    }
    // Index for performance
    db.run('CREATE INDEX IF NOT EXISTS idx_tables_current_waiter ON tables(current_waiter_id)');
  }
}
```

### 2.2 Backend - Tables IPC Handler Update

**File:** `electron/ipc/tables.js`

**Update `tables:getAll` handler to join with users:**
```javascript
ipcMain.handle('tables:getAll', async (event) => {
  const db = getDb();
  const stmt = db.prepare(`
    SELECT 
      t.*,
      u.name as waiter_name,
      u.role as waiter_role
    FROM tables t
    LEFT JOIN users u ON t.current_waiter_id = u.id
    ORDER BY t.floor_name, t.table_number
  `);
  const tables = stmt.getAsObject();
  stmt.free();
  return tables;
});
```

**Add new handler for assigning waiter:**
```javascript
ipcMain.handle('tables:assignWaiter', async (event, tableId, waiterId) => {
  const db = getDb();
  const stmt = db.prepare('UPDATE tables SET current_waiter_id = ? WHERE id = ?');
  stmt.run([waiterId || null, tableId]);
  stmt.free();
  emitChanged('tables-changed');
  return { success: true };
});
```

**File:** `electron/preload.js`
```javascript
tables: {
  // ... existing
  assignWaiter: (tableId, waiterId) => invoke('tables:assignWaiter', tableId, waiterId),
}
```

**File:** `electron/ipc/operations.js`
```javascript
'tables:assignWaiter': { lan: true, roles: OM },
```

### 2.3 Frontend - Table Grid Display

**File:** `src/screens/TablesPOS.jsx` or `src/screens/TablesScreen.jsx`

**Update table tile to show waiter:**
```javascript
// In the table tile rendering
<div className="relative">
  <div className="text-2xl font-bold">{table.table_number}</div>
  {table.waiter_name && (
    <div className="text-xs text-gray-500 mt-1 flex items-center gap-1">
      <User className="w-3 h-3" />
      {table.waiter_name.slice(0, 10)}
    </div>
  )}
</div>
```

**Add context menu option to assign waiter:**
```javascript
// In table context menu
{currentUser.role === 'owner' || currentUser.role === 'manager' ? (
  <Menu.Item onClick={() => setShowWaiterAssign(table)}>
    <User className="w-4 h-4 mr-2" />
    Assign Waiter
  </Menu.Item>
) : null}
```

**Add waiter assignment modal:**
```javascript
const [showWaiterAssign, setShowWaiterAssign] = useState(null)
const [waiters, setWaiters] = useState([])

useEffect(() => {
  window.api.users.getAll().then(setWaiters)
}, [])

const handleAssignWaiter = async (waiterId) => {
  const r = await window.api.tables.assignWaiter(showWaiterAssign.id, waiterId)
  if (r.success) {
    setShowWaiterAssign(null)
    loadTables()
  }
}

// Modal JSX
{showWaiterAssign && (
  <Modal isOpen={!!showWaiterAssign} onClose={() => setShowWaiterAssign(null)} title={`Assign Waiter - Table ${showWaiterAssign.table_number}`}>
    <div className="space-y-2">
      <button onClick={() => handleAssignWaiter(null)} className="w-full text-left px-3 py-2 hover:bg-gray-100 rounded">Unassigned</button>
      {waiters.filter(u => u.role === 'waiter').map(w => (
        <button key={w.id} onClick={() => handleAssignWaiter(w.id)} className="w-full text-left px-3 py-2 hover:bg-gray-100 rounded">{w.name}</button>
      ))}
    </div>
  </Modal>
)}
```

### 2.4 Testing Checklist

- [ ] Create migration v92 and verify it runs
- [ ] Assign waiter to table via context menu
- [ ] Verify waiter name shows on table tile
- [ ] Unassign waiter and verify display clears
- [ ] Test on mobile PWA (if applicable)
- [ ] Verify table assignment persists after refresh

---

## Phase 3: Task Assignment System (3-4 days)

### Objective
Allow managers to assign tasks to waiters and track completion.

### 3.1 Database Migration (v93)

**File:** `database/db.js` - Add to `migrations` array

```javascript
{
  version: 93,
  description: 'Create waiter_tasks table for task assignment',
  up: (db) => {
    db.run(`
      CREATE TABLE IF NOT EXISTS waiter_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        waiter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        table_id INTEGER REFERENCES tables(id) ON DELETE SET NULL,
        task_type TEXT NOT NULL CHECK(task_type IN ('serve','take_order','clear_table','deliver_food','deliver_drinks','other')),
        description TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','in_progress','completed','cancelled')),
        assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        assigned_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        completed_at TEXT,
        notes TEXT DEFAULT ''
      )
    `);
    db.run('CREATE INDEX IF NOT EXISTS idx_waiter_tasks_waiter ON waiter_tasks(waiter_id)');
    db.run('CREATE INDEX IF NOT EXISTS idx_waiter_tasks_status ON waiter_tasks(status)');
    db.run('CREATE INDEX IF NOT EXISTS idx_waiter_tasks_table ON waiter_tasks(table_id)');
  }
}
```

### 3.2 Backend - Waiter Tasks IPC Handlers

**File:** `electron/ipc/waiterTasks.js` (new file)

```javascript
const { getDb, emitChanged } = require('../db');

ipcMain.handle('waiterTasks:assign', async (event, data) => {
  const db = getDb();
  const userId = event.sender.session?.user?.id;
  
  const stmt = db.prepare(`
    INSERT INTO waiter_tasks (waiter_id, table_id, task_type, description, status, assigned_by, assigned_at, notes)
    VALUES (?, ?, ?, ?, 'pending', ?, datetime('now','localtime'), ?)
  `);
  stmt.run([data.waiter_id, data.table_id, data.task_type, data.description, userId, data.notes || '']);
  stmt.free();
  
  emitChanged('waiter-tasks-changed');
  return { success: true };
});

ipcMain.handle('waiterTasks:list', async (event, waiterId = null, status = null) => {
  const db = getDb();
  
  let sql = `
    SELECT 
      wt.*,
      w.name as waiter_name,
      t.table_number,
      a.name as assigned_by_name
    FROM waiter_tasks wt
    LEFT JOIN users w ON wt.waiter_id = w.id
    LEFT JOIN tables t ON wt.table_id = t.id
    LEFT JOIN users a ON wt.assigned_by = a.id
    WHERE 1=1
  `;
  const params = [];
  
  if (waiterId) {
    sql += ' AND wt.waiter_id = ?';
    params.push(waiterId);
  }
  if (status) {
    sql += ' AND wt.status = ?';
    params.push(status);
  }
  
  sql += ' ORDER BY wt.assigned_at DESC';
  
  const stmt = db.prepare(sql);
  const tasks = stmt.getAsObject(...params);
  stmt.free();
  return tasks;
});

ipcMain.handle('waiterTasks:update', async (event, taskId, data) => {
  const db = getDb();
  
  const updates = [];
  const params = [];
  
  if (data.status !== undefined) {
    updates.push('status = ?');
    params.push(data.status);
    if (data.status === 'completed') {
      updates.push('completed_at = datetime("now","localtime")');
    }
  }
  if (data.notes !== undefined) {
    updates.push('notes = ?');
    params.push(data.notes);
  }
  
  params.push(taskId);
  
  const stmt = db.prepare(`UPDATE waiter_tasks SET ${updates.join(', ')} WHERE id = ?`);
  stmt.run(...params);
  stmt.free();
  
  emitChanged('waiter-tasks-changed');
  return { success: true };
});

ipcMain.handle('waiterTasks:complete', async (event, taskId) => {
  const db = getDb();
  
  const stmt = db.prepare(`
    UPDATE waiter_tasks 
    SET status = 'completed', completed_at = datetime('now','localtime')
    WHERE id = ?
  `);
  stmt.run([taskId]);
  stmt.free();
  
  emitChanged('waiter-tasks-changed');
  return { success: true };
});

module.exports = {}; // Handlers registered above
```

**File:** `electron/main.js` - Import the module
```javascript
require('./ipc/waiterTasks');
```

**File:** `electron/preload.js`
```javascript
waiterTasks: {
  assign: (data) => invoke('waiterTasks:assign', data),
  list: (waiterId, status) => invoke('waiterTasks:list', waiterId, status),
  update: (taskId, data) => invoke('waiterTasks:update', taskId, data),
  complete: (taskId) => invoke('waiterTasks:complete', taskId),
}
```

**File:** `electron/ipc/operations.js`
```javascript
'waiterTasks:assign': { lan: true, roles: OM },
'waiterTasks:list': { lan: true, roles: null },
'waiterTasks:update': { lan: true, roles: WSTAFF },
'waiterTasks:complete': { lan: true, roles: WSTAFF },
```

### 3.3 Frontend - Task Assignment Screen (Desktop)

**File:** `src/screens/TaskAssignment.jsx` (new file)

```javascript
import React, { useState, useEffect } from 'react'
import { Plus, User, Check, Clock, X, Table } from 'lucide-react'
import { TopBar } from '../components/TopBar'
import { Button } from '../components/shared/Button'
import { Modal } from '../components/Modal'
import { Input, Select } from '../components/shared/Input'
import { Badge } from '../components/shared/Button'
import { useToast } from '../components/Toast'
import { useAuthStore } from '../store/authStore'

const TASK_TYPES = [
  { value: 'serve', label: 'Serve Table' },
  { value: 'take_order', label: 'Take Order' },
  { value: 'clear_table', label: 'Clear Table' },
  { value: 'deliver_food', label: 'Deliver Food' },
  { value: 'deliver_drinks', label: 'Deliver Drinks' },
  { value: 'other', label: 'Other' },
]

const STATUS_COLORS = {
  pending: 'amber',
  in_progress: 'blue',
  completed: 'green',
  cancelled: 'gray',
}

export function TaskAssignment() {
  const toast = useToast()
  const { user: currentUser } = useAuthStore()
  const [tasks, setTasks] = useState([])
  const [waiters, setWaiters] = useState([])
  const [tables, setTables] = useState([])
  const [showAssign, setShowAssign] = useState(false)
  const [filterStatus, setFilterStatus] = useState('')
  const [form, setForm] = useState({ waiter_id: '', table_id: '', task_type: 'serve', description: '', notes: '' })

  useEffect(() => {
    loadTasks()
    loadWaiters()
    loadTables()
  }, [filterStatus])

  const loadTasks = async () => {
    const data = await window.api.waiterTasks.list(null, filterStatus || null)
    setTasks(data)
  }

  const loadWaiters = async () => {
    const users = await window.api.users.getAll()
    setWaiters(users.filter(u => u.role === 'waiter'))
  }

  const loadTables = async () => {
    const data = await window.api.tables.getAll()
    setTables(data)
  }

  const handleAssign = async () => {
    if (!form.waiter_id) { toast.error('Please select a waiter'); return }
    if (!form.task_type) { toast.error('Please select a task type'); return }
    
    const r = await window.api.waiterTasks.assign(form)
    if (!r.success) { toast.error('Failed to assign task'); return }
    
    toast.success('Task assigned')
    setShowAssign(false)
    setForm({ waiter_id: '', table_id: '', task_type: 'serve', description: '', notes: '' })
    loadTasks()
  }

  const handleUpdateStatus = async (taskId, status) => {
    const r = await window.api.waiterTasks.update(taskId, { status })
    if (r.success) {
      toast.success('Task updated')
      loadTasks()
    }
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <TopBar title="Task Assignment" subtitle="Assign and track waiter tasks"
        actions={<Button size="sm" icon={Plus} onClick={() => setShowAssign(true)}>Assign Task</Button>}
      />
      <div className="px-6 pt-4 bg-white border-b border-gray-200 pb-3">
        <div className="flex gap-2">
          <Select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
            <option value="">All Status</option>
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </Select>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-6">
        <div className="grid grid-cols-1 gap-3 max-w-4xl">
          {tasks.map(task => (
            <div key={task.id} className="bg-white border rounded-xl p-4 flex items-center gap-4">
              <div className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white flex-shrink-0 bg-${STATUS_COLORS[task.status]}-500`}>
                {task.waiter_name?.slice(0, 2).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-gray-900">{task.waiter_name}</span>
                  <Badge variant={STATUS_COLORS[task.status]}>{task.status}</Badge>
                </div>
                <div className="text-xs text-gray-500 mt-0.5">
                  {TASK_TYPES.find(t => t.value === task.task_type)?.label} {task.table_number && `- Table ${task.table_number}`}
                </div>
                {task.description && <div className="text-xs text-gray-600 mt-1">{task.description}</div>}
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                {task.status === 'pending' && (
                  <button onClick={() => handleUpdateStatus(task.id, 'in_progress')} className="p-2 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50">
                    <Clock className="w-4 h-4" />
                  </button>
                )}
                {(task.status === 'pending' || task.status === 'in_progress') && (
                  <button onClick={() => handleUpdateStatus(task.id, 'completed')} className="p-2 rounded-lg text-gray-400 hover:text-green-600 hover:bg-green-50">
                    <Check className="w-4 h-4" />
                  </button>
                )}
                {(task.status === 'pending' || task.status === 'in_progress') && (
                  <button onClick={() => handleUpdateStatus(task.id, 'cancelled')} className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50">
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Assign Task Modal */}
      <Modal isOpen={showAssign} onClose={() => setShowAssign(false)} title="Assign Task" size="sm"
        footer={<><Button variant="secondary" onClick={() => setShowAssign(false)}>Cancel</Button><Button onClick={handleAssign}>Assign</Button></>}
      >
        <div className="space-y-4">
          <Select label="Waiter *" value={form.waiter_id} onChange={e => setForm(f => ({...f, waiter_id: e.target.value}))}>
            <option value="">Select Waiter</option>
            {waiters.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
          <Select label="Task Type *" value={form.task_type} onChange={e => setForm(f => ({...f, task_type: e.target.value}))}>
            {TASK_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </Select>
          <Select label="Table (Optional)" value={form.table_id} onChange={e => setForm(f => ({...f, table_id: e.target.value}))}>
            <option value="">No Table</option>
            {tables.map(t => <option key={t.id} value={t.id}>{t.table_number}</option>)}
          </Select>
          <Input label="Description" placeholder="Task details..." value={form.description} onChange={e => setForm(f => ({...f, description: e.target.value}))} />
          <Input label="Notes" placeholder="Additional notes..." value={form.notes} onChange={e => setForm(f => ({...f, notes: e.target.value}))} />
        </div>
      </Modal>
    </div>
  )
}
```

**File:** `src/App.jsx` - Add route
```javascript
import { TaskAssignment } from './screens/TaskAssignment'
// ...
<Route path="/tasks" element={<ProtectedRoute><TaskAssignment /></ProtectedRoute>} />
```

**File:** `src/components/Sidebar.jsx` - Add nav item
```javascript
{nav.tasks && <SidebarItem to="/tasks" icon={ClipboardList}>Tasks</SidebarItem>}
```

### 3.4 Frontend - My Tasks Screen (Mobile PWA)

**File:** `public/mobile/app.js`

**Add new screen:**
```javascript
// Add to screen registry
const SCREENS = {
  // ... existing
  myTasks: renderMyTasks,
}

function renderMyTasks() {
  const tasks = state.myTasks || []
  const currentUser = state.user
  
  return `
    <div class="screen">
      <div class="header">
        <button onclick="navTo('tables')">${ic('back')}</button>
        <h1>My Tasks</h1>
        <button onclick="refreshMyTasks()">${ic('refresh')}</button>
      </div>
      <div class="content">
        ${tasks.length === 0 ? '<div class="empty">No pending tasks</div>' : ''}
        ${tasks.map(t => `
          <div class="card task-card status-${t.status}">
            <div class="task-header">
              <span class="task-type">${TASK_TYPE_LABELS[t.task_type] || t.task_type}</span>
              <span class="status-badge">${t.status}</span>
            </div>
            ${t.table_number ? `<div class="task-table">${ic('grid')} Table ${t.table_number}</div>` : ''}
            ${t.description ? `<div class="task-desc">${t.description}</div>` : ''}
            <div class="task-meta">
              <span>${ic('clock')} ${formatTime(t.assigned_at)}</span>
            </div>
            ${t.status === 'pending' ? `
              <div class="task-actions">
                <button onclick="startTask(${t.id})">Start</button>
                <button onclick="completeTask(${t.id})" class="primary">Complete</button>
              </div>
            ` : ''}
            ${t.status === 'in_progress' ? `
              <div class="task-actions">
                <button onclick="completeTask(${t.id})" class="primary">Complete</button>
              </div>
            ` : ''}
          </div>
        `).join('')}
      </div>
    </div>
  `
}

// Add to state refresh
async function refreshMyTasks() {
  if (!state.user) return
  const tasks = await invoke('waiterTasks:list', state.user.id, null)
  state.myTasks = tasks
  state.fetchedAt = Date.now()
  render()
}

// Add task actions
async function startTask(taskId) {
  const r = await invoke('waiterTasks:update', taskId, { status: 'in_progress' })
  if (r.success) refreshMyTasks()
}

async function completeTask(taskId) {
  const r = await invoke('waiterTasks:complete', taskId)
  if (r.success) refreshMyTasks()
}

const TASK_TYPE_LABELS = {
  serve: 'Serve Table',
  take_order: 'Take Order',
  clear_table: 'Clear Table',
  deliver_food: 'Deliver Food',
  deliver_drinks: 'Deliver Drinks',
  other: 'Other',
}
```

**Add navigation button in tables screen:**
```javascript
// In tables screen header, add button
<button onclick="navTo('myTasks')" class="icon-btn">${ic('bell')}</button>
```

### 3.5 Frontend - Task Completion Report

**File:** `src/components/reports/panels.jsx`

**Add new panel:**
```javascript
export function TaskCompletionPanel({ onBack }) {
  const [range, setRange] = useState(defaultRange())
  const { data, loading, error } = useReport(
    () => window.api.waiterTasks.list(null, null).then(tasks => 
      tasks.filter(t => t.assigned_at >= range.start && t.assigned_at <= range.end)
    ),
    [range]
  )
  const tasks = Array.isArray(data) ? data : []
  
  const byWaiter = tasks.reduce((acc, t) => {
    if (!acc[t.waiter_id]) acc[t.waiter_id] = { name: t.waiter_name, total: 0, completed: 0, pending: 0 }
    acc[t.waiter_id].total++
    if (t.status === 'completed') acc[t.waiter_id].completed++
    if (t.status === 'pending') acc[t.waiter_id].pending++
    return acc
  }, {})

  return (
    <ReportShell title="Task Completion" description="Task completion by waiter"
      onBack={onBack} loading={loading} error={error} isEmpty={tasks.length === 0}
      stats={[
        { label: 'Total Tasks', value: tasks.length },
        { label: 'Completed', value: tasks.filter(t => t.status === 'completed').length },
        { label: 'Pending', value: tasks.filter(t => t.status === 'pending').length },
      ]}
      filters={<DateRangeBar start={range.start} end={range.end} onChange={setRange} />}
      emptyText="No tasks in this range">
      <table className="w-full">
        <thead>
          <tr className="border-b border-gray-200 text-xs font-bold text-gray-500 uppercase">
            <th className="text-left py-2">Waiter</th>
            <th className="text-right py-2">Total</th>
            <th className="text-right py-2">Completed</th>
            <th className="text-right py-2">Pending</th>
            <th className="text-right py-2">Rate</th>
          </tr>
        </thead>
        <tbody>
          {Object.values(byWaiter).map(w => (
            <tr key={w.name} className="border-b border-gray-100">
              <td className="py-2">{w.name}</td>
              <td className="text-right">{w.total}</td>
              <td className="text-right text-green-600">{w.completed}</td>
              <td className="text-right text-amber-600">{w.pending}</td>
              <td className="text-right">{w.total > 0 ? Math.round(w.completed / w.total * 100) : 0}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ReportShell>
  )
}
```

**File:** `src/screens/Reports.jsx`
```javascript
{ key: 'taskcompletion', label: 'Task Completion', icon: CheckCircle, group: 'Operations', panel: TaskCompletionPanel },
```

### 3.6 Testing Checklist

- [ ] Create migration v93 and verify it runs
- [ ] Assign task to waiter from desktop
- [ ] View tasks on mobile PWA
- [ ] Start task on mobile
- [ ] Complete task on mobile
- [ ] Verify task status updates on desktop
- [ ] Run task completion report
- [ ] Test task cancellation
- [ ] Test task with table assignment
- [ ] Test task without table assignment

---

## Phase 4: Staff-User Link (1 day)

### Objective
Link staff records to user accounts for unified identity.

### 4.1 Frontend - Staff UI Update

**File:** `src/screens/Expenses.jsx`

**Update staff form to include user selection:**
```javascript
const [users, setUsers] = useState([])

useEffect(() => {
  window.api.users.getAll().then(setUsers)
}, [])

// In staff add/edit modal
<Select label="Link to User Account (Optional)" value={form.user_id || ''} onChange={e => setForm(f => ({...f, user_id: e.target.value || null}))}>
  <option value="">No Linked User</option>
  {users.filter(u => u.role === 'waiter').map(u => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
</Select>
```

**Update staff save handler:**
```javascript
const handleSaveStaff = async () => {
  const r = await window.api.expenses.upsertStaff(form)
  if (r.success) {
    toast.success('Staff saved')
    setShowStaff(false)
    loadStaffList()
  }
}
```

**File:** `electron/ipc/expenses.js`

**Update `upsertStaff` to handle user_id:**
```javascript
ipcMain.handle('expenses:upsertStaff', async (event, data) => {
  const db = getDb();
  
  if (data.id) {
    const stmt = db.prepare(`
      UPDATE staff 
      SET name = ?, role_label = ?, phone = ?, joined_on = ?, pay_type = ?, 
          monthly_salary = ?, daily_rate = ?, is_active = ?, user_id = ?, updated_at = datetime('now','localtime')
      WHERE id = ?
    `);
    stmt.run([data.name, data.role_label, data.phone, data.joined_on, data.pay_type, 
              data.monthly_salary, data.daily_rate, data.is_active, data.user_id || null, data.id]);
    stmt.free();
  } else {
    const stmt = db.prepare(`
      INSERT INTO staff (name, role_label, phone, joined_on, pay_type, monthly_salary, daily_rate, is_active, user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
    `);
    stmt.run([data.name, data.role_label, data.phone, data.joined_on, data.pay_type, 
              data.monthly_salary, data.daily_rate, data.is_active, data.user_id || null]);
    stmt.free();
  }
  
  emitChanged('staff-changed');
  return { success: true };
});
```

### 4.2 Mobile PWA - Login Enhancement

**File:** `public/mobile/app.js`

**Update login to use staff-linked PIN:**
```javascript
// In loginWithPin function
async function loginWithPin(pin) {
  const r = await invoke('auth:loginWithPin', { pin })
  if (r.success) {
    state.user = r.user
    state.token = r.token
    state.fetchedAt = Date.now()
    // If user is linked to staff, load staff info
    if (r.user.staff_id) {
      state.staff = await invoke('expenses:getStaffById', r.user.staff_id)
    }
    saveState()
    navTo('tables')
  } else {
    showToast(r.error || 'Invalid PIN')
  }
}
```

**File:** `electron/ipc/auth.js`

**Update loginWithPin to return staff_id:**
```javascript
ipcMain.handle('auth:loginWithPin', async (event, { pin }) => {
  const db = getDb();
  
  const stmt = db.prepare(`
    SELECT u.*, s.id as staff_id
    FROM users u
    LEFT JOIN staff s ON s.user_id = u.id
    WHERE u.pin = ? AND u.is_active = 1
  `);
  const user = stmt.getAsObject(pin);
  stmt.free();
  
  if (!user) {
    return { success: false, error: 'Invalid PIN' };
  }
  
  // Create session
  const token = createSession(user.id);
  
  return { success: true, user, token };
});
```

### 4.3 Reports - Staff Salary Integration

**File:** `electron/ipc/reports.js`

**Update waiterPayments to include salary:**
```javascript
ipcMain.handle('reports:waiterPayments', async (event, start, end, waiterId = null) => {
  const db = getDb();
  
  let sql = `
    SELECT 
      u.id as waiter_id,
      u.name as waiter_name,
      s.monthly_salary,
      s.daily_rate,
      s.pay_type,
      COUNT(DISTINCT o.id) as order_count,
      COUNT(DISTINCT o.table_id) as tables_served,
      COALESCE(SUM(b.grand_total), 0) as total_sales,
      COALESCE(SUM(b.grand_total), 0) / NULLIF(COUNT(DISTINCT o.id), 0) as avg_order_value
    FROM users u
    LEFT JOIN staff s ON s.user_id = u.id
    LEFT JOIN orders o ON o.served_by = u.id
    LEFT JOIN bills b ON o.id = b.order_id AND b.is_voided = 0
    WHERE u.role = 'waiter'
      AND o.created_at >= ? AND o.created_at <= ?
  `;
  
  const params = [start, end];
  
  if (waiterId) {
    sql += ' AND u.id = ?';
    params.push(waiterId);
  }
  
  sql += ' GROUP BY u.id, u.name, s.monthly_salary, s.daily_rate, s.pay_type ORDER BY total_sales DESC';
  
  const stmt = db.prepare(sql);
  const rows = stmt.getAsObject(...params);
  stmt.free();
  
  return rows;
});
```

**File:** `src/components/reports/panels.jsx`

**Update WaiterPerformancePanel to show salary:**
```javascript
// Add salary column to table
head: [{ label: 'Waiter' }, { label: 'Orders', right: true }, { label: 'Tables', right: true }, { label: 'Avg Order', right: true }, { label: 'Total Sales', right: true }, { label: 'Salary', right: true }]

// Add salary to rows
rows.map((r) => [
  r.waiter_name, 
  r.order_count, 
  r.tables_served, 
  fmtC(r.avg_order_value, currency), 
  fmtC(r.total_sales, currency),
  r.monthly_salary ? fmtC(r.monthly_salary, currency) + '/mo' : r.daily_rate ? fmtC(r.daily_rate, currency) + '/day' : '—'
])
```

### 4.4 Testing Checklist

- [ ] Link staff to user in Expenses screen
- [ ] Verify staff-user link persists
- [ ] Login with linked user on mobile PWA
- [ ] Verify staff info loads on mobile
- [ ] Check waiter performance report shows salary
- [ ] Test unlinking staff from user

---

## Final QA & Testing (2 days)

### Integration Testing

- [ ] Test all 4 phases together
- [ ] Create waiter user, link to staff
- [ ] Assign waiter to table
- [ ] Create orders as waiter
- [ ] Assign tasks to waiter
- [ ] Complete tasks on mobile
- [ ] Run all waiter reports
- [ ] Verify data consistency across all features

### Performance Testing

- [ ] Test with 100+ orders per waiter
- [ ] Test with 50+ active tasks
- [ ] Verify report queries complete < 2s
- [ ] Test mobile PWA with slow network

### Edge Cases

- [ ] Delete waiter user - verify orders retain served_by
- [ ] Delete table - verify tasks handle null table_id
- [ ] Cancel task - verify it doesn't count in completion
- [ ] Unassign waiter from table - verify display updates
- [ ] Link/unlink staff - verify no data loss

### Documentation

- [ ] Update ADMIN_GUIDE.md with waiter features
- [ ] Add waiter task assignment screenshots
- [ ] Document mobile PWA task workflow
- [ ] Update INSTALLATION_GUIDE.md if needed

---

## Migration Version Notes

**Critical:** All migrations must be numbered above the highest live schema version.

**Current live versions (as of 2026-11-03):**
- Sarovar: v90
- Prince: v51
- Deepali: v57

**New migrations:**
- v91: orders.served_by
- v92: tables.current_waiter_id  
- v93: waiter_tasks table

**Verification script:** Run `SELECT MAX(version) FROM schema_version` on each client DB before numbering new migrations.

---

## Rollback Plan

If any phase needs rollback:

1. **Database:** Create backup before each migration
2. **Code:** Git branch per phase for easy revert
3. **Data:** Use migration down() functions if needed
4. **UI:** Feature flags can disable new screens

---

## Deployment Checklist

- [ ] All migrations tested on staging DB
- [ ] All IPC handlers tested with role permissions
- [ ] Mobile PWA tested on real phone
- [ ] Reports export to PDF/CSV verified
- [ ] Performance benchmarks met
- [ ] Documentation updated
- [ ] Client training material prepared
- [ ] Support handover documented

---

## Success Criteria

- ✅ Waiters can be assigned to tables
- ✅ Orders track which waiter served them
- ✅ Waiter performance reports show sales and metrics
- ✅ Tasks can be assigned to waiters
- ✅ Waiters can view and complete tasks on mobile
- ✅ Staff records can link to user accounts
- ✅ All features work with existing role permissions
- ✅ No performance degradation
- ✅ Mobile PWA remains responsive
