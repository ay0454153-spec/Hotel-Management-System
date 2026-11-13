const XLSX = require('xlsx');
const wb = XLSX.readFile('C:/Users/sachR/Downloads/godown ntp.xls');
console.log('sheets:', wb.SheetNames);
for (const name of wb.SheetNames) {
  const ws = wb.Sheets[name];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  console.log(`--- ${name}: ${rows.length} rows ---`);
  rows.slice(0, 60).forEach((r, i) => console.log(i, JSON.stringify(r)));
  if (rows.length > 60) console.log('... +' + (rows.length - 60) + ' more');
}
