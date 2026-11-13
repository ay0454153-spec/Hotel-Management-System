// READ-ONLY: dump categories from client Excel sources
const XLSX = require('xlsx')
const FILES = [
  'C:\\Users\\sachR\\Downloads\\Menu.xlsx',
  'C:\\Users\\sachR\\Downloads\\Dipali_Hotel_Menu_Master_SCM_Checked.xlsx'
]
const CAT_HINT = /cat|group|type|brand|section|depart|family/i

for (const f of FILES) {
  console.log('\n========================================')
  console.log('FILE:', f)
  console.log('========================================')
  let wb
  try { wb = XLSX.readFile(f) } catch (e) { console.log('READ ERR:', e.message); continue }
  console.log('Sheets:', wb.SheetNames.join(' | '))
  for (const sn of wb.SheetNames) {
    const ws = wb.Sheets[sn]
    const rows = XLSX.utils.sheet_to_json(ws, { defval: '' })
    console.log(`\n--- Sheet "${sn}" — ${rows.length} rows ---`)
    if (!rows.length) continue
    const cols = Object.keys(rows[0])
    console.log('Columns:', cols.join(' | '))
    // dump first 2 rows as samples
    console.log('Sample row 1:', JSON.stringify(rows[0]).slice(0, 400))
    if (rows[1]) console.log('Sample row 2:', JSON.stringify(rows[1]).slice(0, 400))
    // unique values for every column that looks category-ish OR has <=40 distinct values
    for (const c of cols) {
      const vals = {}
      rows.forEach(r => { const v = String(r[c]).trim(); if (v !== '') vals[v] = (vals[v] || 0) + 1 })
      const keys = Object.keys(vals)
      if (CAT_HINT.test(c) || keys.length <= 30) {
        console.log(`\n  [${c}] — ${keys.length} distinct:`)
        keys.sort((a, b) => vals[b] - vals[a]).forEach(k => console.log(`    ${String(k).slice(0, 90)}  (${vals[k]})`))
      }
    }
  }
}
