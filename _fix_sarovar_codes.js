// Populate menu_items.short_code (text codes) + barcode (apostrophe-prefixed EANs).
const XLSX = require('xlsx'), fs = require('fs'), path = require('path'), initSqlJs = require('sql.js');
(async () => {
  const wb = XLSX.readFile('C:/Users/sachR/Downloads/Item_AreawisePrice_99722.csv');
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });

  const SQL = await initSqlJs();
  const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
  const db = new SQL.Database(fs.readFileSync(DB));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };

  const menu = all('SELECT id, name, barcode, short_code, peg_size_ml FROM menu_items');
  const byName = new Map(menu.map(r => [String(r[1]).toLowerCase().trim(), { id: r[0], barcode: r[2], short: r[3], peg: r[4] }]));

  let shortSet = 0, shortSkipped = 0, bcSet = 0, bcSkipped = [];
  const shortQ = db.prepare('UPDATE menu_items SET short_code=? WHERE id=? AND (short_code IS NULL OR short_code=\'\')');
  const bcQ = db.prepare('UPDATE menu_items SET barcode=? WHERE id=? AND (barcode IS NULL OR barcode=\'\')');
  db.run('BEGIN');

  for (const r of rows) {
    const raw = String(r.ItemShortCode || '').trim();
    if (!raw) continue;
    const nm = String(r.ItemName || '').trim();
    if (/^\d{8,14}$/.test(raw)) continue; // pure EANs already imported

    if (/^'\d{8,14}$/.test(raw)) {
      // apostrophe-prefixed EAN — strip quote, match the base (sealed) menu row
      const ean = raw.slice(1);
      const base = nm.replace(/\s*\(\(.*?\)\)\s*/g, '').toLowerCase().trim();
      const cands = menu.filter(m => String(m[1]).toLowerCase().trim() === base || String(m[1]).toLowerCase().trim().startsWith(base));
      const sealed = cands.find(m => m[4] === null || m[4] === 0);
      const already = all('SELECT id FROM menu_items WHERE barcode=?', [ean]);
      if (already.length) { bcSkipped.push([nm, 'ean already on id ' + already[0][0]]); continue; }
      if (sealed) { bcQ.run([ean, sealed[0]]); bcSet++; }
      else bcSkipped.push([nm, 'no sealed row found (' + cands.length + ' cands)']);
      continue;
    }

    // text short code → short_code on the name-matched menu item
    const m = byName.get(nm.toLowerCase());
    if (m) shortQ.run([raw, m.id]) && shortSet++; else shortSkipped++;
  }
  shortQ.free(); bcQ.free();
  db.run('COMMIT');
  fs.writeFileSync(DB, Buffer.from(db.export()));

  const db2 = new SQL.Database(fs.readFileSync(DB));
  const a2 = (s, p = []) => { const r = db2.exec(s, p); return r.length ? r[0].values : []; };
  console.log(`short_code set: ${shortSet} | csv rows unmatched: ${shortSkipped}`);
  console.log(`barcode set (stripped): ${bcSet} | skipped:`, JSON.stringify(bcSkipped));
  console.log('DB now — barcode:', a2(`SELECT COUNT(*) FROM menu_items WHERE barcode<>''`)[0][0],
    '| short_code:', a2(`SELECT COUNT(*) FROM menu_items WHERE short_code<>''`)[0][0]);
  console.log('food short_code:', a2(`SELECT COUNT(*) FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen' AND m.short_code<>''`)[0][0]);
  console.log('samples:', JSON.stringify(a2(`SELECT name,short_code FROM menu_items WHERE short_code<>'' ORDER BY short_code LIMIT 12`)));
  console.log('stripped-EAN rows:', JSON.stringify(a2(`SELECT name,barcode FROM menu_items WHERE barcode IN ('080432400395','080432400630','082184090466')`)));
  db.close(); db2.close();
})();
