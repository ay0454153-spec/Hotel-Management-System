const XLSX = require('xlsx');
const files = [
  'C:/Users/sachR/Downloads/counter ntp.xlsx',
  'C:/Users/sachR/Downloads/Godawn Stock Nov 2026.xlsx',
];
for (const f of files) {
  console.log('\n#####################', f);
  const wb = XLSX.readFile(f);
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const ref = ws['!ref'];
    console.log(`--- ${name}: ref=${ref} ---`);
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    // header block: first 12 rows, print non-empty cells only with col index
    rows.slice(0, 12).forEach((r, i) => {
      const cells = r.map((v, ci) => (v !== '' ? `${ci}:${JSON.stringify(v)}` : null)).filter(Boolean);
      console.log(`r${i}:`, cells.slice(0, 40).join(' | '), cells.length > 40 ? `...(+${cells.length - 40})` : '');
    });
    console.log('total rows:', rows.length, 'cols in widest:', Math.max(...rows.map(r => r.length)));
  }
}
