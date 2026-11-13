// Exact category names + headers in Dipali_Hotel_Menu_Master_SCM_Checked (1).xlsx
const XLSX = require('xlsx');
const F = 'C:/Users/sachR/Downloads/Dipali_Hotel_Menu_Master_SCM_Checked (1).xlsx';
const wb = XLSX.readFile(F);
console.log('sheets:', wb.SheetNames.join(', '));
for (const sn of wb.SheetNames) {
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '' });
  console.log('\n==', sn, rows.length, 'rows ==');
  const hi = rows.findIndex(r => r.filter(c => String(c).trim()).length >= 3);
  for (let i = 0; i < Math.min(hi + 1, 5); i++) console.log(`  r${i}:`, JSON.stringify(rows[i]).slice(0, 250));
  if (hi < 0) { console.log('  empty'); continue; }
  const hdr = rows[hi].map(String);
  console.log('  headers:', hdr.join(' | '));
  hdr.forEach((h, ci) => {
    if (!/categor|category|group|type|class/i.test(h)) return;
    const vals = {};
    rows.slice(hi + 1).forEach(r => { const v = String(r[ci] || '').trim(); if (v) vals[v] = (vals[v] || 0) + 1; });
    console.log('  <<' + h + '>> exact:', JSON.stringify(vals));
  });
}
