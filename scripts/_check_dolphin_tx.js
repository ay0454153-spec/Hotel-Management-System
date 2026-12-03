// Check the live hotel-dolphin DB for transaction/dev-session data that
// should NOT ship in a client seed (bills, orders, shifts, purchases).
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB = path.join(
  process.env.APPDATA,
  'samindra-dev', 'hotelbardost-app-c2a56036',
  'clients', 'hotel-dolphin', 'samindra.db'
);

const TABLES = ['bills', 'orders', 'order_items', 'bill_items', 'payments',
  'shifts', 'purchases', 'purchase_items', 'stock_movements', 'khata_entries',
  'expenses', 'sales_returns'];

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DB));
  for (const t of TABLES) {
    try {
      const r = db.exec(`SELECT COUNT(*) AS c FROM ${t}`)[0];
      console.log(t.padEnd(18), r.values[0][0]);
    } catch (e) {
      console.log(t.padEnd(18), '(no table)');
    }
  }
})();
