const fs = require('fs'), path = require('path'), initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  console.log('=== which rows carry barcodes ===');
  console.log('by peg flag:', JSON.stringify(all(`SELECT CASE WHEN peg_size_ml IS NULL THEN 'sealed/other' ELSE 'peg' END, COUNT(*) FROM menu_items WHERE barcode<>'' GROUP BY 1`)));
  console.log('barcoded bar items sample:', JSON.stringify(all(`SELECT name, barcode, peg_size_ml, inventory_item_id, price FROM menu_items WHERE barcode<>'' AND inventory_item_id IS NOT NULL LIMIT 6`)));
  console.log('barcoded rows w/o inventory link:', all(`SELECT COUNT(*) FROM menu_items WHERE barcode<>'' AND inventory_item_id IS NULL`)[0][0]);

  console.log('=== what a Chivas scan hits vs its peg siblings ===');
  const chivas = all(`SELECT id,name,price,peg_size_ml,inventory_item_id,barcode FROM menu_items WHERE inventory_item_id IN (SELECT inventory_item_id FROM menu_items WHERE id=38) OR inventory_item_id IN (SELECT parent_item_id FROM inventory_items WHERE id=(SELECT inventory_item_id FROM menu_items WHERE id=38))`);
  console.log('  scan target id38:', JSON.stringify(all('SELECT id,name,price,peg_size_ml,barcode FROM menu_items WHERE id=38')));
  console.log('  siblings via same inv link:', JSON.stringify(chivas.map(r => r.slice(0, 4))));
  // brand grouping: how do peg rows relate? check name-prefix siblings
  console.log('  name-prefix siblings:', JSON.stringify(all(`SELECT id,name,peg_size_ml,price FROM menu_items WHERE name LIKE 'Chivas Regal 12 750%' ORDER BY peg_size_ml`)));

  console.log('=== peg sibling coverage across barcoded brands ===');
  console.log('  barcoded sealed rows whose inv item has peg rows:', JSON.stringify(all(`
    SELECT COUNT(*) FROM menu_items s
    WHERE s.barcode<>'' AND s.peg_size_ml IS NULL
      AND EXISTS (SELECT 1 FROM menu_items p WHERE p.peg_size_ml IS NOT NULL
        AND (p.inventory_item_id = s.inventory_item_id
             OR p.inventory_item_id IN (SELECT id FROM inventory_items WHERE parent_item_id = s.inventory_item_id)))`)));
  console.log('  barcoded sealed rows with NO peg siblings:', JSON.stringify(all(`
    SELECT COUNT(*) FROM menu_items s
    WHERE s.barcode<>'' AND s.peg_size_ml IS NULL
      AND NOT EXISTS (SELECT 1 FROM menu_items p WHERE p.peg_size_ml IS NOT NULL
        AND (p.inventory_item_id = s.inventory_item_id
             OR p.inventory_item_id IN (SELECT id FROM inventory_items WHERE parent_item_id = s.inventory_item_id)))`)));
  db.close();
})();
