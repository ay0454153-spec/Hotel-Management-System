// READ-ONLY post-exec checks:
// a) duplicate Kingfisher Strong 500ml rows in master xlsx (MRP disagreement)
// b) remaining pegCheck gaps -> which are spirit cats (shouldn't be skipped)
// c) bacardilimon brand rows in DB now
const fs = require('fs')
const path = require('path')
const os = require('os')
const XLSX = require('xlsx')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const MASTER = 'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx'

initSqlJs().then(SQL => {
  const wb = XLSX.readFile(MASTER)
  const sheet = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null })
  console.log('KINGFISHER SHEET ROWS:')
  sheet.filter(r => /kingfisher.*500|500.*kingfisher/i.test(String(r['Menu Name'] || '')))
    .forEach(r => console.log(' ', r['Menu Name'], '| size', r['Size'], '| mrp', r['MRP (₹)'], '| sell', r['Selling Price (₹)'], '| cat', r['Category']))

  const tmp = path.join(os.tmpdir(), 'dpl-pc-' + Date.now() + '.db')
  fs.copyFileSync(DB, tmp)
  const db = new SQL.Database(fs.readFileSync(tmp))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  console.log('KINGFISHER DB ROWS:')
  all(`SELECT m.id, m.name, m.price, m.is_available, i.mrp FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.name LIKE '%ingfisher%500%'`).forEach(r => console.log(' ', JSON.stringify(r)))

  console.log('BACARDI LIMON ROWS:')
  all(`SELECT id, name, price, peg_size_ml, is_available FROM menu_items WHERE name LIKE '%Limon%'`).forEach(r => console.log(' ', JSON.stringify(r)))

  // category of each remaining peg-gap xlsx name (via DB brand rows)
  const o = JSON.parse(fs.readFileSync('scripts/_deepali_audit_out.json', 'utf8'))
  const cats = {}
  for (const g of o.pegCheck) {
    const rows = all(`SELECT c.name c FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id WHERE REPLACE(REPLACE(LOWER(m.name),' ',''),'ml','') LIKE ? LIMIT 1`,
      ['%' + String(g.dbBrand).slice(0, 10) + '%'])
    const c = rows[0] ? rows[0].c || 'none' : 'no-match'
    cats[c] = (cats[c] || 0) + 1
  }
  console.log('PEGGAP CATEGORIES:', JSON.stringify(cats))
  db.close(); fs.unlinkSync(tmp)
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
