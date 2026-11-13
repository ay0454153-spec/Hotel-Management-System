// Wipe leftover order-linked tables (bar_orders etc.) + re-verify FK.
const fs = require('fs');
const initSqlJs = require('sql.js');
const F = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali_forClient\\samindra.db';
const EXTRA = ['bar_orders', 'kitchen_orders', 'waiter_tasks', 'bar_order_items', 'kot_order_items', 'order_events', 'table_sessions', 'bottle_trackers', 'order_claims', 'pour_claims', 'bill_splits', 'split_payments'];
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(F));
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o; };
  const run = (s, p = []) => { const st = db.prepare(s); st.bind(p); st.step(); st.free(); };
  const one = s => all(s)[0];
  const tables = all("SELECT name FROM sqlite_master WHERE type='table'").map(t => t.name);
  db.run('BEGIN');
  try {
    for (const t of EXTRA) {
      if (!tables.includes(t)) continue;
      const n = one(`SELECT COUNT(*) n FROM ${t}`).n;
      if (n > 0) { run(`DELETE FROM ${t}`); console.log(`wiped ${t}: ${n}`); }
      const seq = all("SELECT name FROM sqlite_sequence WHERE name=?", [t]);
      if (seq.length) run('DELETE FROM sqlite_sequence WHERE name=?', [t]);
    }
    // safety net: any OTHER table still referencing a wiped table -> report only
    db.run('COMMIT');
  } catch (e) { db.run('ROLLBACK'); console.log('TX FAILED:', e.message); process.exit(1); }
  fs.writeFileSync(F, Buffer.from(db.export()));
  const fk = all('PRAGMA foreign_key_check');
  const byTable = {};
  fk.forEach(v => { byTable[v.table] = (byTable[v.table] || 0) + 1; });
  console.log('fk:', fk.length, JSON.stringify(byTable));
  console.log('integrity:', JSON.stringify(all('PRAGMA integrity_check')[0]));
  console.log('bills:', one('SELECT COUNT(*) n FROM bills').n, '| bar_orders:', tables.includes('bar_orders') ? one('SELECT COUNT(*) n FROM bar_orders').n : 'n/a');
  db.close();
}).catch(e => console.log('ERR', e.message));
