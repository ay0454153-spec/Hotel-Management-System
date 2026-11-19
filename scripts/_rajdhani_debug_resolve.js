const fs = require('fs');
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function splitItem(name) {
  const m = String(name).replace(/\s+/g, ' ').trim();
  const sizeM = m.match(/(\d+)\s*(ML|LTR)?\s*$/i);
  if (sizeM) {
    let size = +sizeM[1];
    if (/LTR/i.test(sizeM[2] || '') && size < 100) size *= 1000;
    return { stem: norm(m.slice(0, sizeM.index)), size };
  }
  return { stem: norm(m), size: null };
}
const lines = fs.readFileSync('C:/Users/sachR/Downloads/Hotel_Rajdhani_Stock_Sales_01-15Apr2026.csv', 'utf8').split(/\r?\n/);
for (const line of lines) {
  if (!line.trim() || /^SR_NO/i.test(line)) continue;
  const c = line.split(',');
  if (c.length < 8) continue;
  const item = c[1].trim();
  const { stem, size } = splitItem(item);
  console.log(`${c[0].padStart(3)} | ${item.padEnd(30)} | stem='${stem}' size=${size}`);
}
