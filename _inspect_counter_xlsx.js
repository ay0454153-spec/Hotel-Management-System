// Inspect "counter Stock October 2026.xlsx" (already expanded to %TEMP%\counter_stock_xlsx)
const fs = require('fs');
const path = require('path');
const dir = path.join(process.env.TEMP, 'counter_stock_xlsx', 'xl');

// shared strings
const ssXml = fs.readFileSync(path.join(dir, 'sharedStrings.xml'), 'utf8');
const ss = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
  (m[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [])
    .map((t) => t.replace(/<[^>]+>/g, '')).join(''));

function colToIdx(ref) { // A->0, AA->26
  let n = 0; for (const c of ref) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1;
}
function parseSheet(file, maxRows, maxCols) {
  const xml = fs.readFileSync(file, 'utf8');
  const rows = [];
  for (const rm of xml.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const rIdx = Number(rm[1]); if (rIdx > maxRows) break;
    const cells = [];
    for (const cm of rm[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\/>/g)) {
      const attrs = cm[1] ?? cm[3] ?? '';
      const ref = attrs.match(/r="([A-Z]+)\d+"/);
      const typ = attrs.match(/t="(\w+)"/);
      const val = (cm[2] ?? '').match(/<v>([\s\S]*?)<\/v>|<is><t[^>]*>([\s\S]*?)<\/t><\/is>/);
      if (!ref) continue;
      const ci = colToIdx(ref[1]); if (ci >= maxCols) continue;
      let v = val ? (val[1] ?? val[2] ?? '') : '';
      if (typ && typ[1] === 's') v = ss[Number(v)] ?? v;
      cells[ci] = v;
    }
    rows[rIdx] = cells;
  }
  return rows;
}

for (const [name, file] of [['ClosingStock', 'sheet1.xml'], ['Sheet1', 'sheet2.xml']]) {
  const rows = parseSheet(path.join(dir, 'worksheets', file), 12, 40);
  console.log(`\n===== ${name} (first 12 rows x 40 cols) =====`);
  rows.forEach((r, i) => {
    if (!r) return;
    const filled = r.map((v, c) => v === undefined || v === '' ? null : `${String.fromCharCode(65 + (c % 26))}${i}:${v}`).filter(Boolean);
    console.log(`row ${i}:`, filled.slice(0, 25).join(' | '));
  });
}
// dimension of each sheet
for (const file of ['sheet1.xml', 'sheet2.xml']) {
  const xml = fs.readFileSync(path.join(dir, 'worksheets', file), 'utf8');
  const d = xml.match(/<dimension ref="([^"]+)"/);
  console.log(file, 'dimension:', d && d[1]);
}
