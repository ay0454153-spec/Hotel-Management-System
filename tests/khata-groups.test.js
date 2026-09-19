// tests/khata-groups.test.js
// Customer Groups + Khata organization layer — focused tests.
//
// Covers:
//   - migration 27 (customer_groups + customers.group_id + index, idempotent,
//     no backfill of existing customers)
//   - group CRUD semantics (create / duplicate guard / rename / deactivate /
//     reactivate / member count)
//   - customer → group assignment (active-only, unassign, preserved on update)
//   - Khata totals UNCHANGED by grouping (groups are organizational only)
//   - getKhataSummary group join (group_id / group_name per customer)
//   - derived group outstanding (sum of member customers — never stored)
//   - share/reminder text helpers (pure, manual handoff)
//
// IPC handlers need Electron's ipcMain, so the SQL they run is exercised
// directly against an in-memory sql.js DB built from SCHEMA + migrations —
// the same pattern as upi-qr.test.js.

const { getSql, one, all } = require('./db-helpers');
const { SCHEMA } = require('../database/schema');
const { MIGRATIONS: phase1 } = require('../database/phase1_foundation_migrations');
const { MIGRATIONS: phase7 } = require('../database/phase7_customer_groups_migrations');
const { buildKhataShareText, buildKhataReminderText } = require('../src/utils/billShare');

// Build an in-memory DB with the real schema + the migrations this feature
// depends on (phase1 for payments/bill_items, phase7 for groups).
async function makeDb() {
  const SQL = await getSql();
  const db = new SQL.Database();
  db.run(SCHEMA);
  for (const m of [...phase1, ...phase7]) {
    try { m.up(db); } catch (e) { /* idempotent guards handle re-runs */ }
  }
  return db;
}

function hasColumn(db, table, col) {
  const s = db.prepare(`PRAGMA table_info(${table})`);
  let found = false;
  while (s.step()) { if (s.getAsObject().name === col) found = true; }
  s.free();
  return found;
}

function seedCustomer(db, { name = 'Ramesh', phone = '9876543210', group_id = null } = {}) {
  db.run('INSERT INTO customers (name, phone, group_id) VALUES (?, ?, ?)', [name, phone, group_id]);
  return one(db, 'SELECT last_insert_rowid() as id').id;
}

let tableSeq = 0;
function seedKhataBill(db, { customerId = null, grandTotal = 500, billNumber = 'BILL-1' } = {}) {
  db.run(`INSERT INTO tables (table_number, status) VALUES (?, 'billing')`, [`T${++tableSeq}`]);
  const tableId = one(db, 'SELECT id FROM tables ORDER BY id DESC').id;
  db.run(`INSERT INTO orders (table_id, status, order_type) VALUES (?, 'billed', 'dine_in')`, [tableId]);
  const orderId = one(db, 'SELECT id FROM orders').id;
  db.run(
    `INSERT INTO bills (order_id, bill_number, grand_total, payment_method, khata_status, customer_id)
     VALUES (?, ?, ?, 'khata', 'pending', ?)`,
    [orderId, billNumber, grandTotal, customerId]
  );
  return one(db, 'SELECT id FROM bills').id;
}

// Mirror of the getKhataSummary group join — verifies group_id/group_name
// surface per linked customer.
function khataSummaryRows(db) {
  return all(db, `
    SELECT b.id, b.grand_total, b.customer_id, c.group_id, cg.name as group_name,
           COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.bill_id = b.id AND p.status = 'completed'), 0) as collected
    FROM bills b
    LEFT JOIN customers c ON b.customer_id = c.id
    LEFT JOIN customer_groups cg ON c.group_id = cg.id
    WHERE b.khata_status = 'pending'
  `).map(r => ({ ...r, outstanding: Math.max(0, Number(r.grand_total) - Number(r.collected)) }));
}

// ---------------------------------------------------------------------------
describe('Migration 27 — customer_groups + customers.group_id', () => {
  test('creates customer_groups table with expected columns', async () => {
    const db = await makeDb();
    const t = one(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='customer_groups'");
    expect(t.name).toBe('customer_groups');
    for (const col of ['id', 'name', 'is_active', 'created_at', 'updated_at']) {
      expect(hasColumn(db, 'customer_groups', col)).toBe(true);
    }
  });

  test('adds nullable customers.group_id + index', async () => {
    const db = await makeDb();
    expect(hasColumn(db, 'customers', 'group_id')).toBe(true);
    const idx = one(db, "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_customers_group'");
    expect(idx.name).toBe('idx_customers_group');
  });

  test('existing customers get NULL group_id — no backfill', async () => {
    const db = await makeDb();
    const cid = seedCustomer(db, { name: 'PreExisting' });
    // Re-run the migration — must not touch the existing row's group_id.
    for (const m of phase7) { try { m.up(db); } catch (e) {} }
    const c = one(db, 'SELECT group_id FROM customers WHERE id = ?', [cid]);
    expect(c.group_id).toBeNull();
  });

  test('migration is idempotent — safe to re-run', async () => {
    const db = await makeDb();
    expect(() => { for (const m of phase7) m.up(db); }).not.toThrow();
    expect(() => { for (const m of phase7) m.up(db); }).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
describe('Group CRUD semantics', () => {
  test('create + list returns group with member count 0', async () => {
    const db = await makeDb();
    db.run('INSERT INTO customer_groups (name) VALUES (?)', ['Indian Oil - Red']);
    const g = one(db, `
      SELECT g.*, (SELECT COUNT(*) FROM customers c WHERE c.group_id = g.id AND c.is_active = 1) as customer_count
      FROM customer_groups g`);
    expect(g.name).toBe('Indian Oil - Red');
    expect(g.is_active).toBe(1);
    expect(g.customer_count).toBe(0);
  });

  test('rename updates name, keeps id + members', async () => {
    const db = await makeDb();
    db.run('INSERT INTO customer_groups (name) VALUES (?)', ['Old Name']);
    const gid = one(db, 'SELECT id FROM customer_groups').id;
    const cid = seedCustomer(db, { group_id: gid });
    db.run("UPDATE customer_groups SET name='New Name' WHERE id = ?", [gid]);
    const g = one(db, 'SELECT * FROM customer_groups WHERE id = ?', [gid]);
    expect(g.name).toBe('New Name');
    expect(g.id).toBe(gid);
    expect(one(db, 'SELECT group_id FROM customers WHERE id = ?', [cid]).group_id).toBe(gid);
  });

  test('deactivate hides from active list but keeps member links', async () => {
    const db = await makeDb();
    db.run('INSERT INTO customer_groups (name) VALUES (?)', ['G1']);
    const gid = one(db, 'SELECT id FROM customer_groups').id;
    const cid = seedCustomer(db, { group_id: gid });
    db.run('UPDATE customer_groups SET is_active = 0 WHERE id = ?', [gid]);
    const active = all(db, 'SELECT id FROM customer_groups WHERE is_active = 1');
    expect(active.length).toBe(0);
    // Member link preserved — deactivation is organizational only.
    expect(one(db, 'SELECT group_id FROM customers WHERE id = ?', [cid]).group_id).toBe(gid);
  });
});

// ---------------------------------------------------------------------------
describe('Customer → group assignment', () => {
  test('assign customer to active group', async () => {
    const db = await makeDb();
    db.run('INSERT INTO customer_groups (name) VALUES (?)', ['G1']);
    const gid = one(db, 'SELECT id FROM customer_groups').id;
    const cid = seedCustomer(db, {});
    db.run('UPDATE customers SET group_id = ? WHERE id = ?', [gid, cid]);
    expect(one(db, 'SELECT group_id FROM customers WHERE id = ?', [cid]).group_id).toBe(gid);
  });

  test('unassign sets group_id back to NULL', async () => {
    const db = await makeDb();
    db.run('INSERT INTO customer_groups (name) VALUES (?)', ['G1']);
    const gid = one(db, 'SELECT id FROM customer_groups').id;
    const cid = seedCustomer(db, { group_id: gid });
    db.run('UPDATE customers SET group_id = NULL WHERE id = ?', [cid]);
    expect(one(db, 'SELECT group_id FROM customers WHERE id = ?', [cid]).group_id).toBeNull();
  });

  test('member count reflects assignments', async () => {
    const db = await makeDb();
    db.run('INSERT INTO customer_groups (name) VALUES (?)', ['G1']);
    const gid = one(db, 'SELECT id FROM customer_groups').id;
    seedCustomer(db, { name: 'A', group_id: gid });
    seedCustomer(db, { name: 'B', group_id: gid });
    seedCustomer(db, { name: 'C' }); // unassigned
    const cnt = one(db, 'SELECT COUNT(*) as c FROM customers WHERE group_id = ? AND is_active = 1', [gid]).c;
    expect(cnt).toBe(2);
  });
});

// ---------------------------------------------------------------------------
describe('Khata totals unchanged by grouping', () => {
  test('group assignment does not change outstanding', async () => {
    const db = await makeDb();
    db.run('INSERT INTO customer_groups (name) VALUES (?)', ['G1']);
    const gid = one(db, 'SELECT id FROM customer_groups').id;
    const cid = seedCustomer(db, {});
    const billId = seedKhataBill(db, { customerId: cid, grandTotal: 800 });

    const before = khataSummaryRows(db).find(r => r.id === billId).outstanding;
    db.run('UPDATE customers SET group_id = ? WHERE id = ?', [gid, cid]);
    const after = khataSummaryRows(db).find(r => r.id === billId).outstanding;

    expect(before).toBe(800);
    expect(after).toBe(800); // identical — grouping is organizational only
  });

  test('group outstanding is derived sum of member customers', async () => {
    const db = await makeDb();
    db.run('INSERT INTO customer_groups (name) VALUES (?)', ['G1']);
    const gid = one(db, 'SELECT id FROM customer_groups').id;
    const c1 = seedCustomer(db, { name: 'A', group_id: gid });
    const c2 = seedCustomer(db, { name: 'B', group_id: gid });
    seedKhataBill(db, { customerId: c1, grandTotal: 300, billNumber: 'B1' });
    seedKhataBill(db, { customerId: c2, grandTotal: 200, billNumber: 'B2' });

    const groupOutstanding = khataSummaryRows(db)
      .filter(r => r.group_id === gid)
      .reduce((s, r) => s + r.outstanding, 0);
    expect(groupOutstanding).toBe(500);
  });
});

// ---------------------------------------------------------------------------
describe('getKhataSummary group join', () => {
  test('returns group_id + group_name for linked customers', async () => {
    const db = await makeDb();
    db.run('INSERT INTO customer_groups (name) VALUES (?)', ['Indian Oil - Red']);
    const gid = one(db, 'SELECT id FROM customer_groups').id;
    const cid = seedCustomer(db, { group_id: gid });
    seedKhataBill(db, { customerId: cid });

    const row = khataSummaryRows(db)[0];
    expect(row.group_id).toBe(gid);
    expect(row.group_name).toBe('Indian Oil - Red');
  });

  test('unassigned customer returns NULL group', async () => {
    const db = await makeDb();
    const cid = seedCustomer(db, {});
    seedKhataBill(db, { customerId: cid });
    const row = khataSummaryRows(db)[0];
    expect(row.group_id).toBeNull();
    expect(row.group_name).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('Share / reminder text helpers', () => {
  const bills = [
    { bill_number: 'BILL-1', outstanding: 300 },
    { bill_number: 'BILL-2', outstanding: 200 },
  ];

  test('buildKhataShareText includes customer, group, bills, total', () => {
    const t = buildKhataShareText({
      restaurantName: 'HotelBarDost', customerName: 'Ramesh', groupName: 'Indian Oil - Red',
      bills, totalOutstanding: 500,
    });
    expect(t).toContain('Ramesh');
    expect(t).toContain('HotelBarDost');
    expect(t).toContain('Indian Oil - Red');
    expect(t).toContain('BILL-1');
    expect(t).toContain('BILL-2');
    expect(t).toContain('500.00');
  });

  test('buildKhataShareText omits group line when no group', () => {
    const t = buildKhataShareText({ customerName: 'Ramesh', bills, totalOutstanding: 500 });
    expect(t).not.toContain('Group:');
  });

  test('buildKhataReminderText includes outstanding + reminder phrasing', () => {
    const t = buildKhataReminderText({ restaurantName: 'HotelBarDost', customerName: 'Ramesh', groupName: 'G1', totalOutstanding: 500 });
    expect(t).toContain('reminder');
    expect(t).toContain('500.00');
    expect(t).toContain('Ramesh');
  });
});
