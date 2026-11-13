// Extract counter sealed + loose stock per item from "counter Stock October 2026.xlsx".
// Day block = 15 cols at start=dateCol-4: 0 Open,1 OpenSBR,2 Recv,3 RecvSBR,
// 4 Closing,5 ClosingSBR,6 Sales,7 SaleSBR,8 TotalSale,
// 9 LooseOpen,10 LooseRecv,11 LooseWeight,12 LooseClose,13 LooseSale,14 fixedReq.
// Sealed cols go blank later in the month -> take LAST non-empty Closing.
// Loose: last day with a numeric LooseClose weight -> open-bottle remainder.
const XLSX = require('xlsx');
const fs = require('fs');
const wb = XLSX.readFile('C:/Users/sachR/Downloads/counter Stock October 2026.xlsx');
const rows = XLSX.utils.sheet_to_json(wb.Sheets['ClosingStock'], { header: 1, defval: '' });

const dayStarts = [];
for (let c = 0; c < rows[0].length; c++) {
  const v = rows[0][c];
  if (typeof v === 'string' && /^\d{2}\.\d{2}\.\d{4}$/.test(v.trim())) {
    dayStarts.push({ date: v.trim(), start: c - 4 });
  }
}

const items = [];
for (let i = 2; i < rows.length; i++) {
  const r = rows[i];
  const name = String(r[4] || '').trim();
  if (!name) continue;
  const sizeMl = Number(r[5]) || null;
  const wFull = Number(r[0]) || null, wEmpty = Number(r[1]) || null;

  let sealed = 0, sealedDate = null;
  let looseW = null, looseDate = null;
  for (const d of dayStarts) {
    const c = r[d.start + 4];
    if (c !== '' && c != null && !isNaN(Number(c))) { sealed = Number(c); sealedDate = d.date; }
    const lw = r[d.start + 12];
    if (lw !== '' && lw != null && !isNaN(Number(lw)) && Number(lw) > 0) { looseW = Number(lw); looseDate = d.date; }
  }
  let looseFrac = 0;
  if (looseW != null && wFull && wEmpty && wFull > wEmpty) {
    looseFrac = (looseW - wEmpty) / (wFull - wEmpty);
    if (looseFrac < 0) looseFrac = 0;
    if (looseFrac > 1) looseFrac = 1;
  }
  items.push({ name, size: r[5], sealed, sealedDate, looseW, looseDate, looseFrac: +looseFrac.toFixed(4) });
}

const sealedNz = items.filter((x) => x.sealed > 0);
const looseNz = items.filter((x) => x.looseFrac > 0.01);
console.log('rows:', items.length, '| sealed>0:', sealedNz.length, '| openBottle>0:', looseNz.length);
console.log('--- SEALED (last closing) ---');
sealedNz.forEach((x) => console.log(` ${x.name} [${x.size}] sealed=${x.sealed} @${x.sealedDate}`));
console.log('--- OPEN BOTTLES (loose) ---');
looseNz.forEach((x) => console.log(` ${x.name} [${x.size}] looseW=${Math.round(x.looseW)}g =${x.looseFrac}btl @${x.looseDate}`));
fs.writeFileSync(__dirname + '/_counter_book.json', JSON.stringify({ sealedNz, looseNz }, null, 2));
