// READ-ONLY: SCM file Category <-> DB category crosswalk (join via scm_item_code)
const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
const XLSX_FILE = 'C:\\Users\\sachR\\Downloads\\Dipali_Hotel_Menu_Master_SCM_Checked.xlsx'
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const wb = XLSX.readFile(XLSX_FILE)
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' })

  const bySku = {}
  all('SELECT id, name, category, excise_class, scm_item_code FROM inventory_items').forEach(r => { if (r.scm_item_code) bySku[r.scm_item_code] = r })

  const xwalk = {}
  const missing = []
  rows.forEach(r => {
    const scm = String(r['HSN / SCM Code'] || '').trim()
    const scmCat = String(r['Category'] || '').trim()
    const it = bySku[scm]
    if (!it) return missing.push({ scm, scmCat, menu: r['Menu Name'] })
    const k = scmCat + '  ==>  ' + (it.category || '(null)') + '  [excise_class=' + (it.excise_class || '?') + ']'
    xwalk[k] = (xwalk[k] || 0) + 1
  })
  console.log('== SCM Category  ==>  DB inventory.category [excise_class] — row counts ==')
  Object.keys(xwalk).sort().forEach(k => console.log('  ' + k.padEnd(70), xwalk[k]))
  console.log('\n== SCM rows with NO matching DB SKU (' + missing.length + ') ==')
  missing.forEach(m => console.log('  ' + m.scm, '|', m.scmCat, '|', m.menu))

  console.log('\n== DB liquor SKUs NOT in SCM file (no scm_item_code match to file) ==')
  const fileScms = new Set(rows.map(r => String(r['HSN / SCM Code'] || '').trim()))
  all("SELECT name, category, scm_item_code FROM inventory_items WHERE is_liquor=1")
    .filter(i => !fileScms.has(i.scm_item_code || ''))
    .forEach(i => console.log('  ' + (i.category || '-').padEnd(13), i.name, '| scm:', i.scm_item_code || 'NONE'))
  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
