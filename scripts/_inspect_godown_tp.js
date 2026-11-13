const XLSX = require('xlsx');
const wb = XLSX.readFile('C:\\Users\\sachR\\Downloads\\godown tp.xls');
console.log('sheets:', wb.SheetNames);
for (const sn of wb.SheetNames) {
  const ws = wb.Sheets[sn];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  console.log(`\n=== ${sn} (${rows.length} rows) ===`);
  rows.slice(0, 40).forEach((r, i) => console.log(i, JSON.stringify(r)));
  if (rows.length > 40) console.log('... +' + (rows.length - 40) + ' more');
}
