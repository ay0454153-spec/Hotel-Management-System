// DRY RUN — Sarovar opening counter-stock import from counter Stock October 2026.xlsx
// Read-only: parses the last populated day-block, matches inventory_items, computes
// sealed + loose-bottle stock, writes a preview CSV to the client imports folder.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const XLSX_DIR = path.join(process.env.TEMP, 'counter_stock_xlsx', 'xl');
const DAY_IDX = 22; // last populated day-block (audit: idx 22 ≈ Oct 22-23)

function colToIdx(ref) { let n = 0; for (const c of ref) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; }
const decodeEnt = (s) => String(s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

(async () => {
  const ssXml = fs.readFileSync(path.join(XLSX_DIR, 'sharedStrings.xml'), 'utf8');
  const ss = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    (m[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));

  const xml = fs.readFileSync(path.join(XLSX_DIR, 'worksheets', 'sheet1.xml'), 'utf8');
  const sheet = [];
  for (const rm of xml.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const cm of rm[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const ref = (cm[1].match(/r="([A-Z]+)\d+/) || [])[1];
      const typ = (cm[1].match(/t="(\w+)"/) || [])[1];
      const val = (cm[2].match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      if (!ref) continue;
      cells[colToIdx(ref)] = typ === 's' ? ss[Number(val)] : val;
    }
    sheet[Number(rm[1])] = cells;
  }

  // Locate the day-22 block columns from the header row.
  const hdr = sheet[2] || [];
  const colOf = {};
  const names = [];
  hdr.forEach((v, i) => {
    const s = decodeEnt(String(v || '')).replace(/[\s-]+/g, '').toLowerCase();
    names[i] = s;
  });
  // Day blocks start at col 11 (W) repeating every 15. For day idx N: base = 11 + N*15... 
  // but the FIRST block actually begins inside the master cols (H=Opening etc at 7).
  // From audit: Closing cols at [11,26,...] => block offset base = 22 + N*15 for day's own cols.
  // Day-block layout (relative): 0:Opening 1:OpeningSBR 2:Receiving 3:RecSBR 4:Closing 5:ClosingSBR
  //   6:Sales 7:SalesSBR 8:TotalSale 9:LooseOpening 10:LooseRec 11:LooseWeight 12:LooseClosing 13:LooseSale 14:fixedRequired
  const base = 7 + DAY_IDX * 15; // first block starts at col 7 (H)
  const C = { open: base, recv: base + 2, close: base + 4, sales: base + 6, looseOpen: base + 9, looseWt: base + 11, looseClose: base + 12, looseSale: base + 13, fixedReq: base + 14 };
  console.log('day', DAY_IDX, 'block base col', base, '=> headers:', Object.entries(C).map(([k, i]) => `${k}=${names[i] || '?'}`).join(' '));

  // Sheet1 tare table: brand name -> empty g (col B)
  const xml2 = fs.readFileSync(path.join(XLSX_DIR, 'worksheets', 'sheet2.xml'), 'utf8');
  const tare = new Map();
  for (const rm of xml2.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    let name = null, wt = null;
    for (const cm of rm[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const ref = (cm[1].match(/r="([A-Z]+)\d+/) || [])[1];
      const typ = (cm[1].match(/t="(\w+)"/) || [])[1];
      const val = (cm[2].match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      const ci = ref ? colToIdx(ref) : -1;
      if (ci === 0) name = typ === 's' ? ss[Number(val)] : val;
      if (ci === 1) wt = typ === 's' ? ss[Number(val)] : val;
    }
    if (name) tare.set(decodeEnt(name).trim().toLowerCase(), Number(wt));
  }

  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
  const inv = db.exec('SELECT id, name, category, is_liquor, bottle_size_ml FROM inventory_items');
  const invRows = inv[0].values;
  const byName = new Map(invRows.map((r) => [String(r[1]).trim().toLowerCase(), r]));

  const rows = [], unmatched = [];
  let totSealed = 0, totLooseMl = 0, withStock = 0;
  for (let r = 3; r < sheet.length; r++) {
    const row = sheet[r]; if (!row) continue;
    const rawName = row[4]; if (!rawName) continue;
    const name = decodeEnt(String(rawName)).trim();
    if (!name || name === '0' || /^total/i.test(name)) continue;
    const bottleMl = Number(row[5]) || null;      // col F: qty per bottle ml (2000)
    const gPerMl = Number(row[2]) || null;        // col C: weight of liquor per ml
    const fixedQty = Number(row[6]) || null;      // col G: Fixed Qty (counter par)
    const sealed = Number(row[C.close]) || 0;
    const looseG = Number(row[C.looseWt] ?? row[C.looseClose]) || 0;
    const fixedReq = Number(row[C.fixedReq]) || 0;

    const invRow = byName.get(name.toLowerCase())
      || byName.get(name.replace(/\s+/g, ' ').toLowerCase());
    if (!invRow) { unmatched.push(name); continue; }

    // loose: gross bottle weight -> liquor ml via tare (if known) else via g/ml on bottle weight
    let looseMl = 0;
    const t = tare.get(name.toLowerCase());
    if (looseG > 0) {
      if (t && bottleMl) looseMl = Math.max(0, (looseG - t) / (gPerMl || 1.07));
      else if (gPerMl) looseMl = looseG / gPerMl; // loose col may already be liquor-only grams
    }
    const bottleFrac = bottleMl ? looseMl / bottleMl : 0;
    const counter = sealed + bottleFrac;
    if (counter > 0) withStock++;
    totSealed += sealed; totLooseMl += looseMl;
    rows.push([invRow[0], name, invRow[3], bottleMl, sealed, looseG ? looseG.toFixed(1) : '', looseMl ? looseMl.toFixed(0) : '', counter.toFixed(3), fixedQty ?? '', fixedReq]);
  }

  const out = ['inv_id,name,is_liquor,bottle_ml,sealed,loose_g,loose_ml_est,counter_stock,fixed_qty,fixed_req', ...rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))].join('\n');
  const outPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'imports', 'opening_counter_stock_preview.csv');
  fs.writeFileSync(outPath, out);

  console.log(`\nitems: ${rows.length} matched, ${unmatched.length} unmatched`);
  console.log('unmatched:', JSON.stringify(unmatched));
  console.log(`totals: sealed=${totSealed} bottles, loose≈${totLooseMl.toFixed(0)} ml, items with stock>0: ${withStock}`);
  console.log('preview:', outPath);
  console.log('\ntop 12 with stock:');
  rows.filter((r) => Number(r[7]) > 0).slice(0, 12).forEach((r) => console.log(' ', r[1], '| sealed', r[4], '| loose', r[5], 'g →', r[6], 'ml | counter', r[7]));
  db.close();
})();
