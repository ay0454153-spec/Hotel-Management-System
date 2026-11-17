const I = require('sql.js'), fs = require('fs'), p = require('path');
I({ locateFile: f => p.join('node_modules/sql.js/dist', f) }).then(S => {
  const d = new S.Database(fs.readFileSync('C:/Users/sachR/AppData/Roaming/samindra/clients/sarovar/samindra.db'));
  const a = q => d.exec(q).map(r => r.values.map(v => Object.fromEntries(r.columns.map((c, i) => [c, v[i]])))).flat();
  const dump = (l, q) => { console.log('=== ' + l); try { a(q).forEach(r => console.log(JSON.stringify(r))); } catch (e) { console.log('ERR', e.message); } };
  dump('in by ref', "SELECT COALESCE(NULLIF(reference_type,''),'(none)') rt, COUNT(*) n, SUM(quantity) qty FROM stock_movements WHERE movement_type='in' GROUP BY rt");
  dump('in by ref+date', "SELECT date(created_at) d, COALESCE(NULLIF(reference_type,''),'(none)') rt, COUNT(*) n FROM stock_movements WHERE movement_type='in' GROUP BY d, rt ORDER BY d");
  dump('unreferenced in sample', "SELECT id,inventory_item_id,quantity,reason,notes,created_at FROM stock_movements WHERE movement_type='in' AND (reference_type='' OR reference_type IS NULL) LIMIT 10");
  dump('purchase5 items', 'SELECT COUNT(*) n, SUM(quantity) q FROM purchase_items WHERE purchase_id=5');
  dump('in movs ref purchase5', "SELECT COUNT(*) n, SUM(quantity) q FROM stock_movements WHERE movement_type='in' AND reference_type='purchase' AND reference_id=5");
  dump('sm reason dist in', "SELECT COALESCE(reason,'(null)') r, COUNT(*) n FROM stock_movements WHERE movement_type='in' GROUP BY r");
});
