// Audit item_recipee_converted-1.xlsx — what recipes/ingredients does it hold?
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const initSqlJs = require('sql.js');

const XLSX = String.raw`C:\Users\sachR\Downloads\item_recipee_converted-1.xlsx`;
const OUT = path.join(process.env.TEMP, 'recipe_xlsx');

(async () => {

if (!fs.existsSync(path.join(OUT, 'xl'))) {
  fs.mkdirSync(OUT, { recursive: true });
  execSync(`tar -xf "${XLSX}" -C "${OUT}"`);
}
const xl = path.join(OUT, 'xl');
const ssXml = fs.existsSync(path.join(xl, 'sharedStrings.xml')) ? fs.readFileSync(path.join(xl, 'sharedStrings.xml'), 'utf8') : '';
const ss = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
  (m[1].match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));
const wb = fs.readFileSync(path.join(xl, 'workbook.xml'), 'utf8');
console.log('sheets:', [...wb.matchAll(/name="([^"]+)"/g)].map((m) => m[1]));

function colToIdx(ref) { let n = 0; for (const c of ref) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; }
const sheetFile = fs.readdirSync(path.join(xl, 'worksheets')).sort()[0];
const xml = fs.readFileSync(path.join(xl, 'worksheets', sheetFile), 'utf8');
const sheet = [];
for (const rm of xml.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
  const cells = [];
  for (const cm of rm[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
    const ref = (cm[1].match(/r="([A-Z]+)\d+/) || [])[1];
    const typ = (cm[1].match(/t="(\w+)"/) || [])[1];
    const val = (cm[2].match(/<v>([\s\S]*?)<\/v>/) || [])[1];
    if (!ref) continue;
    cells[colToIdx(ref)] = typ === 's' ? ss[Number(val)] : (typ === 'inlineStr' ? cm[2].replace(/<[^>]+>/g, '') : val);
  }
  sheet[Number(rm[1])] = cells;
}
console.log('rows:', sheet.filter(Boolean).length);
for (let i = 0; i < 12 && i < sheet.length; i++) if (sheet[i]) console.log(`r${i}:`, JSON.stringify(sheet[i].slice(0, 14)));

// header row 6: ItemID,ItemName,ItemType,Addon Area,Sap Code,ItemStatus,
//   RawMaterial,Qty,Unit,Area,RawMaterial,Qty,Unit,Area  (two material slots)
const items = new Map(); // itemName -> [ [raw, qty, unit], ... ]
for (let r = 7; r < sheet.length; r++) {
  const row = sheet[r]; if (!row) continue;
  const it = String(row[1] || '').trim();
  if (!it) continue;
  if (!items.has(it)) items.set(it, []);
  for (const off of [6, 10]) {
    const raw = String(row[off] || '').trim();
    if (!raw) continue;
    items.get(it).push([raw, row[off + 1] || '', row[off + 2] || '']);
  }
}
console.log('distinct recipe items:', items.size);
const allIng = new Set(); items.forEach((v) => v.forEach((x) => allIng.add(x[0])));
console.log('distinct raw materials:', allIng.size);
const food = [...items.entries()].filter(([k]) => !/ml\)\)|ML\b|\d+\s?ML/i.test(k)).slice(0, 15);
console.log('sample entries:', JSON.stringify([...items.entries()].slice(0, 6)));
console.log('sample non-ml items:', JSON.stringify(food));
console.log('all raw materials:', JSON.stringify([...allIng]));

// do FOOD items appear as recipe rows? (the user's complaint)
const foodPat = /chicken|mutton|biryani|bhuna|paneer|dal |fry|masala|bhaji|pakoda|manchurian|naan|roti|tikka|egg|fish|prawn|papad|salad|besan|gobi|aloo|palak|chana|khichadi|bhurji|saoji|rassa|soup|lollipop|sev|wadi|kabab|kebab|roast|curry|handi|kolhapuri|malvani|tadka|pulao|thali|snack|cigar|soda|water|sprite|glass|breakage|thumps|breezer/i;
const foodRows = [...items.entries()].filter(([k]) => foodPat.test(k) && !/\d+\s?ML\)/i.test(k));
console.log('\nfood-ish recipe items:', foodRows.length);
console.log(JSON.stringify(foodRows.slice(0, 20)));
// items with NO raw material at all
const noRaw = [...items.entries()].filter(([, v]) => v.length === 0).map(([k]) => k);
console.log('items with no raw material:', noRaw.length, JSON.stringify(noRaw.slice(0, 15)));

// which ingredients exist in sarovar inventory?
const SQL = await initSqlJs();
const db = new SQL.Database(fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db')));
const inv = new Set(db.exec('SELECT name FROM inventory_items')[0].values.map((r) => String(r[0]).toLowerCase()));
const missing = [...allIng].filter((i) => !inv.has(i.toLowerCase()));
console.log('ingredients missing from inventory:', missing.length, JSON.stringify(missing.slice(0, 40)));
db.close();
})();
