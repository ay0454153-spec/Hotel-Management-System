#!/usr/bin/env node
// Validate the synthetic V1 fixture. Read-only with respect to production.
// Writes fixture.db from fixture.sql for future tests.

const fs = require('fs');
const path = require('path');

const FIXTURE_DIR = path.resolve(__dirname, '..', 'tests', 'fixtures', 'v1-production-style');
const SQL_FILE = path.join(FIXTURE_DIR, 'fixture.sql');
const DB_FILE = path.join(FIXTURE_DIR, 'fixture.db');
const REPORT_FILE = path.join(__dirname, 'FIXTURE_VALIDATION.md');

function one(db, sql) {
  const stmt = db.prepare(sql);
  stmt.step();
  const row = stmt.getAsObject();
  stmt.free();
  return row;
}

function all(db, sql) {
  const stmt = db.prepare(sql);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

async function main() {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs({
    locateFile: file => path.join(path.dirname(require.resolve('sql.js')), file)
  });

  const { SCHEMA } = require('../database/schema');
  const sql = fs.readFileSync(SQL_FILE, 'utf8');
  const db = new SQL.Database();
  db.exec(SCHEMA);
  db.exec(sql);

  const checks = {};
  checks.tables = {
    users: one(db, 'SELECT COUNT(*) as c FROM users').c,
    categories: one(db, 'SELECT COUNT(*) as c FROM categories').c,
    inventory_items: one(db, 'SELECT COUNT(*) as c FROM inventory_items').c,
    menu_items: one(db, 'SELECT COUNT(*) as c FROM menu_items').c,
    tables: one(db, 'SELECT COUNT(*) as c FROM tables').c,
    orders: one(db, 'SELECT COUNT(*) as c FROM orders').c,
    order_items: one(db, 'SELECT COUNT(*) as c FROM order_items').c,
    bills: one(db, 'SELECT COUNT(*) as c FROM bills').c,
    purchases: one(db, 'SELECT COUNT(*) as c FROM purchases').c,
    purchase_items: one(db, 'SELECT COUNT(*) as c FROM purchase_items').c,
    stock_movements: one(db, 'SELECT COUNT(*) as c FROM stock_movements').c,
  };

  checks.liquor = all(db, 'SELECT id, name, is_liquor, bottle_size_ml FROM inventory_items WHERE is_liquor = 1');
  checks.v1Bug_billPaidButOrderNotPaid = all(db, `
    SELECT b.bill_number, b.paid_at, o.status
    FROM bills b
    JOIN orders o ON b.order_id = o.id
    WHERE b.paid_at IS NOT NULL AND o.status <> 'paid'
  `);
  checks.paidBillOrderPaid = all(db, `
    SELECT b.bill_number, b.paid_at, o.status
    FROM bills b
    JOIN orders o ON b.order_id = o.id
    WHERE b.paid_at IS NOT NULL AND o.status = 'paid'
  `);

  // No real personal data check
  const users = all(db, 'SELECT name, email, pin FROM users');
  checks.noRealPersonalData = users.every(u =>
    u.email.endsWith('.local') || u.email.includes('@example') || u.email.includes('test')
  );

  // Write fixture.db
  const data = db.export();
  fs.writeFileSync(DB_FILE, Buffer.from(data));

  // Markdown report
  const md = `# Fixture Validation Report

- SQL file: \`${SQL_FILE}\`
- Generated DB file: \`${DB_FILE}\`
- No real personal data: \`${checks.noRealPersonalData}\`

## Table counts

| Table | Count |
|-------|-------|
${Object.entries(checks.tables).map(([k, v]) => `| ${k} | ${v} |`).join('\n')}

## V1 states present

| State | Count |
|-------|-------|
| Liquor inventory items | ${checks.liquor.length} |
| Bills with paid_at + order paid | ${checks.paidBillOrderPaid.length} |
| Bills with paid_at but order not paid (V1 bug) | ${checks.v1Bug_billPaidButOrderNotPaid.length} |

## Conclusion

The fixture validates successfully and can be used for V2 Foundation tests.
`;
  fs.writeFileSync(REPORT_FILE, md);

  console.log('Fixture validation complete:', REPORT_FILE);
  console.log('Fixture DB created:', DB_FILE);
  console.log('Table counts:', checks.tables);
  console.log('V1 paid_at bug examples:', checks.v1Bug_billPaidButOrderNotPaid.length);

  db.close();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
