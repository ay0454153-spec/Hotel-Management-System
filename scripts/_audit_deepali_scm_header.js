// Find the real header row + category-like columns in the SCM workbook's sheet 1.
const XLSX = require('xlsx');
const F = 'C:/Users/sachR/Downloads/दीपाली होटल विथ SCM कोड्स.xlsx';
const wb = XLSX.readFile(F);
for (const sn of wb.SheetNames) {
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '' });
  console.log('\n==', sn, rows.length, 'rows ==');
  for (let i = 0; i < Math.min(rows.length, 8); i++) console.log(`  r${i}:`, JSON.stringify(rows[i]).slice(0, 300));
  // locate header row = first row with >=3 non-empty cells containing Brand/SCM/Category
  const hi = rows.findIndex(r => r.filter(c => String(c).trim()).length >= 3 && /brand|scm|categor/i.test(r.join('|')));
  if (hi < 0) { console.log('  no header row found'); continue; }
  const hdr = rows[hi].map(String);
  console.log('  header row', hi, ':', hdr.join(' | '));
  const catIdx = hdr.findIndex(c => /categor/i.test(c));
  if (catIdx < 0) { console.log('  NO Category column'); continue; }
  const vals = {};
  rows.slice(hi + 1).forEach(r => { const v = String(r[catIdx] || '').trim(); if (v) vals[v] = (vals[v] || 0) + 1; });
  console.log('  <<' + hdr[catIdx] + '>> exact:', JSON.stringify(vals));
}
