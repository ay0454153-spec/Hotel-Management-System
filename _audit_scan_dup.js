const fs = require('fs'), path = require('path'), initSqlJs = require('sql.js');
(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  console.log('=== barcode duplication (same EAN on multiple rows → scan ambiguity) ===');
  console.log('barcodes on >1 menu row:', all(`SELECT COUNT(*) FROM (SELECT barcode FROM menu_items WHERE barcode<>'' GROUP BY barcode HAVING COUNT(*)>1)`)[0][0]);
  console.log('rows sharing a dup barcode:', all(`SELECT COUNT(*) FROM menu_items WHERE barcode IN (SELECT barcode FROM menu_items WHERE barcode<>'' GROUP BY barcode HAVING COUNT(*)>1)`)[0][0]);
  console.log('sample dup:', JSON.stringify(all(`SELECT barcode, COUNT(*) c, GROUP_CONCAT(peg_size_ml) FROM menu_items WHERE barcode<>'' GROUP BY barcode HAVING c>1 LIMIT 5`)));
  // which row does LIMIT 1 hit for a dup — lowest id? simulate Chivas
  console.log('scan "080432400395" →', JSON.stringify(all(`SELECT id,name,peg_size_ml,price FROM menu_items WHERE (barcode='080432400395' OR short_code='080432400395') AND is_available=1 LIMIT 1`)));
  console.log('scan "8902136924026" (Bacardi) →', JSON.stringify(all(`SELECT id,name,peg_size_ml,price FROM menu_items WHERE barcode='8902136924026' AND is_available=1 LIMIT 1`)));
  console.log('sealed barcoded rows, peg-sibling count:', all(`SELECT COUNT(*) FROM menu_items s WHERE s.barcode<>'' AND s.peg_size_ml IS NULL AND NOT EXISTS (SELECT 1 FROM menu_items p WHERE p.peg_size_ml IS NOT NULL AND p.inventory_item_id=s.inventory_item_id)`)[0][0]);
  db.close();
})();
