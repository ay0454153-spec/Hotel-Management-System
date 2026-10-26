// Sarovar opening counter-stock import — writes into clients/sarovar/samindra.db.
// Per item: counter_stock = sealed + looseMl/bottleMl, store_stock=0,
// current_stock=counter, counter_par = xlsx Fixed Qty, plus an 'adjustment'
// movement (reference_type='opening', reason='opening_stock') per stocked row
// and an 'opening_pour' seed for loose-bottle rows when the CHECK allows it.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const XLSX_DIR = path.join(process.env.TEMP, 'counter_stock_xlsx', 'xl');
const DB_PATH = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
const DAY_IDX = 22;
const decodeEnt = (s) => String(s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
function colToIdx(ref) { let n = 0; for (const c of ref) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; }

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
  const base = 7 + DAY_IDX * 15;
  const C = { close: base + 4, looseWt: base + 11, looseClose: base + 12, fixedReq: base + 14 };

  // tare table (sheet2)
  const xml2 = fs.readFileSync(path.join(XLSX_DIR, 'worksheets', 'sheet2.xml'), 'utf8');
  const tare = new Map();
  for (const rm of xml2.matchAll(/<row r="\d+"[^>]*>([\s\S]*?)<\/row>/g)) {
    let name = null, wt = null;
    for (const cm of rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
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
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const all = (s, p = []) => { const r = db.exec(s, p); return r.length ? r[0].values : []; };
  const inv = new Map(all('SELECT id, name, bottle_size_ml FROM inventory_items').map((r) => [String(r[1]).trim().toLowerCase(), r]));

  // live CHECK — does stock_movements allow 'opening_pour'?
  const ddl = String(all("SELECT sql FROM sqlite_master WHERE name='stock_movements'")[0][0]);
  const pourOk = /'opening_pour'/.test(ddl);
  console.log('stock_movements allows opening_pour:', pourOk);

  db.run('BEGIN');
  const upd = db.prepare(`UPDATE inventory_items SET counter_stock=?, store_stock=0, current_stock=?, counter_par=COALESCE(?, counter_par), updated_at=datetime('now','localtime') WHERE id=?`);
  const mv = db.prepare(`INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, reason, notes, created_by, created_at) VALUES (?, 'adjustment', ?, 'opening', 'opening_stock', ?, NULL, datetime('now','localtime'))`);
  const pour = pourOk ? db.prepare(`INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reference_type, notes, created_by, created_at) VALUES (?, 'opening_pour', ?, 'opening', ?, NULL, datetime('now','localtime'))`) : null;

  let applied = 0, moves = 0, pours = 0, parSet = 0;
  const misses = [];
  for (let r = 3; r < sheet.length; r++) {
    const row = sheet[r]; if (!row) continue;
    const rawName = row[4]; if (!rawName) continue;
    const name = decodeEnt(String(rawName)).trim();
    if (!name || name === '0' || /^total/i.test(name)) continue;
    const invRow = inv.get(name.toLowerCase()) || inv.get(name.replace(/\s+/g, ' ').toLowerCase());
    if (!invRow) { misses.push(name); continue; }
    const [id, , bottleMl] = invRow;
    const sealed = Number(row[C.close]) || 0;
    const looseG = Number(row[C.looseWt] ?? row[C.looseClose]) || 0;
    const fixedQty = Number(row[6]) || null;
    const gPerMl = Number(row[2]) || null;
    let looseMl = 0;
    const t = tare.get(name.toLowerCase());
    if (looseG > 0) {
      if (t && bottleMl) looseMl = Math.max(0, (looseG - t) / (gPerMl || 1.07));
      else if (gPerMl) looseMl = looseG / gPerMl;
    }
    const counter = Math.round((sealed + (bottleMl ? looseMl / bottleMl : 0)) * 1000) / 1000;
    upd.run([counter, counter, fixedQty, id]);
    applied++;
    if (fixedQty) parSet++;
    if (counter > 0) {
      mv.run([id, counter, `Opening counter stock — sealed ${sealed} btl + loose ${Math.round(looseMl)} ml (counter Stock Oct 2026 xlsx, day-block ${DAY_IDX})`]);
      moves++;
      if (pour && looseMl > 0 && bottleMl) {
        pour.run([id, Math.round((looseMl / bottleMl) * 1000) / 1000, `Open-bottle seed +${Math.round(looseMl)}ml`]);
        pours++;
      }
    }
  }
  upd.free(); mv.free(); if (pour) pour.free();
  if (misses.length) { db.run('ROLLBACK'); console.log('MISSES — rolled back:', misses); process.exit(1); }
  db.run('COMMIT');

  const buf = Buffer.from(db.export());
  fs.writeFileSync(DB_PATH, buf);
  console.log(`applied=${applied} parSet=${parSet} movements=${moves} pourSeeds=${pours} bytes=${buf.length}`);

  // verify
  const db2 = new SQL.Database(buf);
  const a2 = (s) => { const r = db2.exec(s); return r.length ? r[0].values : []; };
  console.log('counter sum:', JSON.stringify(a2('SELECT ROUND(SUM(counter_stock),2), SUM(store_stock), ROUND(SUM(current_stock),2), COUNT(*) FROM inventory_items WHERE counter_stock>0')));
  console.log('sync check (current != store+counter):', JSON.stringify(a2('SELECT COUNT(*) FROM inventory_items WHERE ABS(current_stock - (store_stock + counter_stock)) > 0.001')));
  console.log('opening movements:', JSON.stringify(a2("SELECT COUNT(*) FROM stock_movements WHERE reason='opening_stock'")));
  console.log('sample:', JSON.stringify(a2("SELECT id,name,counter_stock,counter_par FROM inventory_items WHERE counter_stock>0 ORDER BY counter_stock DESC LIMIT 6")));
  db.close(); db2.close();
})();
