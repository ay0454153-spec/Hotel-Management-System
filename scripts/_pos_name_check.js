// Read-only: compare POS Import 'Item Name' (short names) vs what's seeded
// in hotel-krishiraj menu_items.name (currently Full Name column).
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');
const B = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-krishiraj', 'hotel-krishiraj.db');
const CARD = 'C:/Users/sachR/Downloads/New Client Rate Card 01-08-2025.xlsx';
(async () => {
  const wb = XLSX.readFile(CARD);
  const sheet = XLSX.utils.sheet_to_json(wb.Sheets['POS Import'], { defval: '' })
    .filter(r => r['Item Code']);
  const rateKey = Object.keys(sheet[0]).find(k => /^Rate/.test(k));
  const byCode = new Map();
  sheet.forEach(r => {
    if (!String(r[rateKey] || '').trim()) return;
    byCode.set(String(r['Item Code']).trim(), { item: String(r['Item Name']).trim(), full: String(r['Full Name']).trim(), rate: r[rateKey] });
  });
  const SQL = await initSqlJs({ locateFile: f => require.resolve(`sql.js/dist/${f}`) });
  const db = new SQL.Database(fs.readFileSync(B));
  const q = s => { const st = db.prepare(s); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  const menus = q('SELECT id, name, short_code, price FROM menu_items ORDER BY id');
  const APPLY = process.argv.includes('--apply');
  if (APPLY) fs.copyFileSync(B, `${B}.pre-rename-${Date.now()}`);
  let same = 0, diff = 0;
  const changes = [];
  for (const m of menus) {
    const s = byCode.get(m.short_code);
    if (!s) { console.log(`!! ${m.short_code} no sheet row — ${m.name}`); continue; }
    if (m.name === s.item) { same++; continue; }
    diff++;
    changes.push(`${m.short_code}  POS="${m.name}"  → sheet="${s.item}"`);
    if (APPLY) db.run('UPDATE menu_items SET name=? WHERE id=?', [s.item, m.id]);
  }
  console.log(`\nmenu rows: ${menus.length} · already-short-name: ${same} · differ from sheet Item Name: ${diff}`);
  changes.forEach(c => console.log('  ', c));
  if (APPLY) { fs.writeFileSync(B, Buffer.from(db.export())); console.log(`\nAPPLIED: ${diff} names → sheet Item Name`); }
  db.close();
})().catch(e => { console.error(e); process.exit(1); });
