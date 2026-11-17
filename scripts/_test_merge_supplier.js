// Smoke-test the mergeSupplier SQL on a COPY of the sarovar DB.
const init = require('sql.js');
const fs = require('fs');
const path = require('path');
const src = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const tmp = path.join(process.env.TEMP, 'samindra-merge-test.db');
fs.copyFileSync(src, tmp);

init().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(tmp));
  const q = (s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  const run = (s, p = []) => { db.prepare(s).run(p) };

  // Merge supplier 2 (Grand Liquors) INTO 1 (DVW Pvt Ltd)
  const from = 2, to = 1;
  const before = {
    to_items: q('SELECT COUNT(*) c FROM inventory_items WHERE preferred_supplier_id=?', [to])[0].c,
    from_items: q('SELECT COUNT(*) c FROM inventory_items WHERE preferred_supplier_id=?', [from])[0].c,
    suppliers: q('SELECT COUNT(*) c FROM suppliers')[0].c,
  };
  db.run('BEGIN TRANSACTION');
  run('UPDATE purchases SET supplier_id=? WHERE supplier_id=?', [to, from]);
  run('UPDATE supplier_dues SET supplier_id=? WHERE supplier_id=?', [to, from]);
  run('UPDATE supplier_payments SET supplier_id=? WHERE supplier_id=?', [to, from]);
  run('UPDATE expenses SET supplier_id=? WHERE supplier_id=?', [to, from]);
  run('UPDATE inventory_items SET preferred_supplier_id=? WHERE preferred_supplier_id=?', [to, from]);
  run('DELETE FROM suppliers WHERE id=?', [from]);
  db.run('COMMIT');

  const after = {
    to_items: q('SELECT COUNT(*) c FROM inventory_items WHERE preferred_supplier_id=?', [to])[0].c,
    from_items: q('SELECT COUNT(*) c FROM inventory_items WHERE preferred_supplier_id=?', [from])[0].c,
    suppliers: q('SELECT COUNT(*) c FROM suppliers')[0].c,
    loser: q('SELECT COUNT(*) c FROM suppliers WHERE id=?', [from])[0].c,
  };
  console.log('BEFORE', before);
  console.log('AFTER ', after);
  const pass = after.to_items === before.to_items + before.from_items && after.from_items === 0 && after.loser === 0 && after.suppliers === before.suppliers - 1;
  console.log(pass ? 'PASS — merge SQL re-points + deletes correctly' : 'FAIL');
  fs.unlinkSync(tmp);
});
