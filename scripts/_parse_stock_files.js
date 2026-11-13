const XLSX = require('xlsx');
const files = [
  'C:/Users/sachR/Downloads/counter ntp.xlsx',
  'C:/Users/sachR/Downloads/Godawn Stock Nov 2026.xlsx',
];
for (const f of files) {
  console.log('\n#####################', f);
  try {
    const wb = XLSX.readFile(f);
    console.log('sheets:', wb.SheetNames);
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
      console.log(`--- ${name}: ${rows.length} rows ---`);
      rows.slice(0, 30).forEach((r, i) => console.log(i, JSON.stringify(r)));
      if (rows.length > 30) console.log(`... +${rows.length - 30} more rows`);
    }
  } catch (e) {
    console.log('PARSE FAIL:', e.message);
  }
}
