const fs = require('fs');
const initSqlJs = require('sql.js');
const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  const rows = all(`SELECT id,purchase_id,inventory_item_id,item_name,quantity,unit,rate,mrp,tp_no,qty_cases,case_size FROM purchase_items WHERE purchase_id IN (1,2,3,4) ORDER BY purchase_id,id`);
  rows.forEach(r => console.log(JSON.stringify(r)));
  console.log('--- purchases 1-4 excise_exempt/status ---');
  all(`SELECT id,status,excise_exempt,tp_number,created_at FROM purchases WHERE id IN (1,2,3,4)`).forEach(r => console.log(JSON.stringify(r)));
  console.log('--- expenses (cash out / owner) ---');
  all(`SELECT id,expense_number,expense_date,amount,payment_method,payee,shift_id,status,notes FROM expenses ORDER BY id DESC LIMIT 15`).forEach(r => console.log(JSON.stringify(r)));
})();
