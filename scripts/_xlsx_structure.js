// READ-ONLY: dump sheet names, headers, sample rows from both xlsx files.
const XLSX = require('xlsx')
const fs = require('fs')

const files = [
  'C:/Users/sachR/Downloads/Menu.xlsx',
  'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked.xlsx',
]
const out = {}
for (const f of files) {
  const wb = XLSX.readFile(f)
  const info = {}
  for (const sname of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sname], { header: 1, defval: null })
    info[sname] = {
      totalRows: rows.length,
      header: rows[0],
      sample: rows.slice(1, 8),
    }
  }
  out[f.split('/').pop()] = info
}
fs.writeFileSync('scripts/_xlsx_structure.json', JSON.stringify(out, null, 1))
console.log('ok')
