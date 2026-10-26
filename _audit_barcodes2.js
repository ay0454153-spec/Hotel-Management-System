const XLSX = require('xlsx'), fs = require('fs'), path = require('path'), initSqlJs = require('sql.js');
(async () => {
  const wb = XLSX.readFile('C:/Users/sachR/Downloads/Item_AreawisePrice_99722.csv');
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  const nonEan = rows.filter(r => {
    const c = String(r.ItemShortCode || '').trim();
    return c.length > 0 && !/^\d{8,14}$/.test(c);
  });
  console.log('non-EAN ItemShortCode rows:', nonEan.length);
  console.log(JSON.stringify(nonEan.map(r => [r.CategoryName, r.ItemName, r.ItemShortCode]).slice(0, 45)));

  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const names = new Map(all('SELECT id,name FROM menu_items').map(r => [String(r[1]).toLowerCase().trim(), r[0]]));
  let m = 0; const miss = [];
  for (const r of nonEan) {
    if (names.has(String(r.ItemName).toLowerCase().trim())) m++; else miss.push(r.ItemName);
  }
  console.log('non-EAN matching menu by name:', m + '/' + nonEan.length);
  if (miss.length) console.log('misses:', JSON.stringify(miss.slice(0, 15)));
  console.log('barcode samples:', JSON.stringify(all("SELECT name,barcode FROM menu_items WHERE barcode<>'' LIMIT 3")));
  // how are barcodes distributed — kitchen vs bar?
  console.log('barcode by side:', JSON.stringify(all(`SELECT c.item_type, COUNT(*) FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE m.barcode<>'' GROUP BY c.item_type`)));
  // POS: does code read barcode or short_code?
  db.close();
})();
