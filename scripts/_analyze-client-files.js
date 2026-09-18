// Analyze client-supplied spreadsheets: structure, columns, sample rows.
const XLSX = require('xlsx');

const FILES = [
  ['TPDetails', 'C:/Users/sachR/Downloads/File/File/purchase/TPDetails (1).xls'],
  ['Recipe', 'C:/Users/sachR/Downloads/Recipe_Report_2026_09_16_04_28_17.xls'],
  ['RawMaterial', 'C:/Users/sachR/Downloads/RawMaterial_Report_2026_09_16_04_28_06.xlsx'],
];

for (const [label, file] of FILES) {
  console.log('\n========================================');
  console.log(label, '→', file);
  console.log('========================================');
  let wb;
  try {
    wb = XLSX.readFile(file, { cellDates: true });
  } catch (e) {
    console.log('READ ERROR:', e.message);
    continue;
  }
  console.log('Sheets:', wb.SheetNames.join(', '));
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const range = ws['!ref'] || 'none';
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
    console.log(`\n-- Sheet "${name}" range=${range} rows=${rows.length}`);
    // print first 8 rows
    rows.slice(0, 8).forEach((r, i) => {
      console.log(`  R${i}:`, JSON.stringify(r).slice(0, 400));
    });
    if (rows.length > 8) {
      console.log(`  ... (${rows.length - 8} more rows)`);
      // last row
      console.log('  LAST:', JSON.stringify(rows[rows.length - 1]).slice(0, 300));
    }
  }
}
