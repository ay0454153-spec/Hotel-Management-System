// Build ready-to-restore DB for Hotel Rajdhani.
// Base = dev hotel-rajdhani DB (normalized catalog). Applies CSV closing stock,
// swaps in the client's owner user + restaurant_name, fixes zero prices,
// links beverage menu items. Output goes to Downloads — dev DB untouched.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DEV_DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-rajdhani', 'samindra.db');
const CLIENT_DB = 'C:/Users/sachR/Downloads/hotelbardost-backup-1795082410658.db';
const CSV_PATH = 'C:/Users/sachR/Downloads/Hotel_Rajdhani_Stock_Sales_01-15Apr2026.csv';
const OUT_DB = 'C:/Users/sachR/Downloads/HotelRajdhani_Ready_19Nov2026.db';
const STAMP = '2026-11-18 23:59:59'; // yesterday EOD -> today's opening

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// shorthand stem -> dev inventory name stem (normalized). Size matched separately.
const ALIAS = {
  'ib': 'imperialbluewhisky',
  'mc': 'mcdowellsno1whisky',
  'mdr': 'mcdowellsno1rum',
  'omr': 'oldmonkrum',
  'rs': 'royalstagwhisky',
  'rsb': 'royalstagbarrelselectwhisky',
  'rc': 'royalchallengewhisky',
  'rcb': 'royalchallengebeer',
  'rg': 'royalgreenwhisky',
  'blp': 'blenderspridewhisky',
  'bp': 'bagpiperwhisky',
  'dsp': 'dspblackwhisky',
  'sign': 'signaturewhisky',
  'anti': 'antiquitybluewhisky',
  'bdblack': 'blackdogblackwhisky',
  'bdgold': 'blackdoggoldwhisky',
  'blackwhite': 'blackwhitewhisky',      // 'BLACK & WHITE'
  'blacklabel': 'johnniewalkerblacklabel',
  'redlabel': 'johnniewalkerredlabel',
  'jwblonde': 'jwblondewhisky',
  'chivas': 'chivasregalwhisky',
  'americanpride': 'americanpridewhisky',
  'oaksmith': 'oaksmithwhisky',
  'oaksmithgold': 'oaksmithgoldwhisky',
  'oakenglow': 'oakenglowwhisky',
  'singleton': 'singletonwhisky',
  'glenwalk': 'theglenwalkscotchwhisky',
  'vat': 'vat69whisky',
  'masterdelight': 'mastersdelightwhisky',
  'classicgold': 'classicgoldwhisky',
  'vulcanblue': 'vulcanbluewhisky',
  'derbyspecial': 'derbyspecialdeluxewhisky',
  'iconicwhite': 'iconiqwhitewhisky',
  'royalsign': 'royalsignwhisky',
  'brownman': 'brownmanwhisky',
  'edition': 'editionwhisky',
  'sidus': 'siduswhisky',
  'papa': 'papawhisky',
  'drbrandy': 'doctorsbrandy',
  'drygin': 'drygin',
  'gm': 'grandmaster',
  'goldmedalrum': 'goldmedalrum',
  'goldmedalvodka': 'goldmedalvodka',
  'goldmedalwhisky': 'goldmedalwhisky',
  'rockfordc': 'rockfordclassicwhisky',
  'rockfordr': 'rockfordreservewhisky',
  'xclamation': 'xclamation',
  'alfabullrum': 'alfabullrum',
  'darkrum': 'darkrum',
  'puredelight': 'puredelightvodka',
  'sealinkvodka': 'sealinkvodka',
  'smiranoff': 'smirnoffvodka',
  'abcitron': 'absolutcitronvodka',
  'mmvodka': 'magicmomentsvodka',
  'wm': 'whitemischiefvodka',
  'rv': 'romanovvodka',
  'vodka': 'vodka',
  'amstel': 'amstelbeer',
  'bud': 'budweiserbeer',
  'budm': 'budweisermagnumbeer',
  'canon': 'cannon10000beer',
  'highvoltagebeer': 'highvoltagesuperstrongbeer',
  'kf': 'kingfisherbeer',
  'lp': 'londonpilsnerbeer',
  'tuborg': 'tuborgstrongbeer',
  '100piper': '100pipersscotchwhisky',
  'barrel24': 'barrel24premiumwhisky',
  // non-liquor
  'cd250ml': '__direct__', 'cd600ml': '__direct__',
  'soda250ml': '__direct__', 'soda750ml': '__direct__',
  'water1ltr': '__direct__', 'water500ml': '__direct__',
  'snx': '__direct__', 'gf20': '__direct__',
};
const DIRECT = { // csv item name (norm, size incl) -> inv id
  'cd250ml': 109, 'cd600ml': 225, 'soda250ml': 110, 'soda750ml': 226,
  'water1ltr': 227, 'water500ml': 108, 'snx': 111, 'gf20': 112,
};
// csv rows to create fresh (closing>0, no catalog item)
const CREATE_ITEMS = [
  { csvName: 'MADERA WINE', name: 'Madera Wine 750ML', cat: 'Wine & Cold Drinks', size: 750, liquor: 0, price: 300 },
  { csvName: 'SULA WINE S', name: 'Sula Wine 375ML', cat: 'Wine & Cold Drinks', size: 375, liquor: 0, price: 560 },
  { csvName: 'OMR COFFEE', name: 'Old Monk Coffee Rum 180ML', cat: 'Rum', size: 180, liquor: 1, price: 500 },
  { csvName: 'MONSTER CD', name: 'Monster Energy Drink', cat: 'Beverages', size: null, liquor: 0, price: 130 },
  { csvName: 'KINGFISHER ULTRA', name: 'Kingfisher Ultra Beer 650ML', cat: 'Beer', size: 650, liquor: 1, price: 250 },
  { csvName: 'REDBULL', name: 'Red Bull Energy Drink', cat: 'Beverages', size: 250, liquor: 0, price: 140 },
  { csvName: 'SMIRAN OFF 180ML ALL', name: 'Smirnoff Vodka 180ML', cat: 'Vodka', size: 180, liquor: 1, price: 550 },
];

function parseCsv() {
  const lines = fs.readFileSync(CSV_PATH, 'utf8').split(/\r?\n/);
  const rows = [];
  for (const line of lines) {
    if (!line.trim() || /^SR_NO/i.test(line) || /,TOTAL,/i.test(line)) continue;
    const c = line.split(',');
    if (c.length < 8) continue;
    rows.push({
      sr: c[0].trim(), item: c[1].trim(),
      opening: +c[2] || 0, received: +c[3] || 0, total: +c[4] || 0,
      sales: +c[5] || 0, closing: +c[6] || 0, rate: +c[7] || 0, amount: +c[8] || 0,
    });
  }
  return rows;
}

// split "ROYAL STAG 750ML" -> { stem:'royalstag', size:750 }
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

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DEV_DB)); // in-memory copy; DEV file untouched
  const cli = new SQL.Database(fs.readFileSync(CLIENT_DB));
  const q = (d, s, p = []) => { const r = d.exec(s, p); return r.length ? r[0].values : []; };
  const one = (d, s, p = []) => { const v = q(d, s, p); return v.length ? v[0][0] : null; };
  const run = (s, p = []) => db.run(s, p);

  const report = { matched: [], created: [], unmatched: [], priceFix: [], notes: [] };
  const colSet = (t) => new Set(q(db, `PRAGMA table_info(${t})`).map(r => r[1]));
  const invCols = colSet('inventory_items');
  const menCols = colSet('menu_items');
  const insertRow = (t, cols, obj) => {
    const ks = Object.keys(obj).filter(k => cols.has(k));
    run(`INSERT INTO ${t} (${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`, ks.map(k => obj[k]));
  };

  // --- index dev inventory by norm-name and by stem ---
  const inv = q(db, 'SELECT id, name, bottle_size_ml, is_liquor, category FROM inventory_items');
  const invByStemSize = new Map(); // stem -> [{id,size}]
  for (const [id, name, size, liquor, cat] of inv) {
    const st = norm(String(name).replace(/\s*\d+\s*(ml|ltr)\s*$/i, ''));
    if (!invByStemSize.has(st)) invByStemSize.set(st, []);
    invByStemSize.get(st).push({ id, name, size, liquor, cat });
  }
  const resolve = (csvName) => {
    const full = norm(csvName);
    if (DIRECT[full]) { const r = inv.find(x => x[0] === DIRECT[full]); return r ? { id: r[0], name: r[1] } : null; }
    const { stem, size } = splitItem(csvName);
    const aliasStem = ALIAS[stem] || stem;
    if (aliasStem === '__direct__') return null;
    const cands = invByStemSize.get(aliasStem) || [];
    if (!cands.length) return null;
    if (size == null) return cands.length === 1 ? { id: cands[0].id, name: cands[0].name } : null;
    const hit = cands.find(c => c.size === size);
    return hit ? { id: hit.id, name: hit.name } : null;
  };

  // --- create missing catalog items ---
  const catId = new Map(q(db, 'SELECT name, id FROM categories').map(r => [r[1], r[0]]));
  const nextInvId = () => (one(db, 'SELECT MAX(id) FROM inventory_items') || 0) + 1;
  const nextMenuId = () => (one(db, 'SELECT MAX(id) FROM menu_items') || 0) + 1;
  for (const c of CREATE_ITEMS) {
    const exists = inv.find(x => norm(x[1]) === norm(c.name));
    if (exists) { c.invId = exists[0]; continue; }
    c.invId = nextInvId();
    insertRow('inventory_items', invCols, {
      id: c.invId, name: c.name, category: c.cat, unit: 'bottles', bottle_size_ml: c.size,
      is_liquor: c.liquor, excise_class: c.liquor ? 'spirits' : null, origin: c.liquor ? 'im' : null,
      store_stock: 0, counter_stock: 0, current_stock: 0, mrp: 0, is_active: 1,
      created_at: '2026-11-19 00:00:00',
    });
    const mid = nextMenuId();
    insertRow('menu_items', menCols, {
      id: mid, name: c.name, price: c.price, category_id: catId.get(c.cat) || null,
      inventory_item_id: c.invId, is_available: 1, created_at: '2026-11-19 00:00:00',
    });
    report.created.push(`${c.name} (inv ${c.invId}, menu ${mid}, ₹${c.price})`);
  }
  // Grand Master is a vodka brand (client catalog: GRAND MASTER VODKA-*) — fix category
  run("UPDATE inventory_items SET category='Vodka' WHERE id IN (325,326) AND category='Whisky'");
  report.notes.push('Grand Master 180/90 re-categorised Whisky -> Vodka');

  // --- map CSV rows ---
  const csv = parseCsv();
  const stampParams = [];
  for (const r of csv) {
    if (!r.item || /unnamed/i.test(r.item)) { if (r.closing || r.sales) report.unmatched.push(`${r.item} | closing ${r.closing} | rate ${r.rate} — UNIDENTIFIED`); continue; }
    let target = resolve(r.item);
    if (!target) {
      const cr = CREATE_ITEMS.find(x => norm(x.csvName) === norm(r.item));
      if (cr) target = { id: cr.invId, name: cr.name };
    }
    if (!target) {
      if (r.closing || r.sales || r.opening) report.unmatched.push(`${r.item} | open ${r.opening} sold ${r.sales} close ${r.closing} rate ${r.rate}`);
      continue;
    }
    r.invId = target.id; r.invName = target.name;
    report.matched.push(`${r.item} -> ${target.name} (#${target.id}) closing=${r.closing} rate=${r.rate}`);
  }

  // --- apply stock ---
  const invRows = new Map(inv.map(r => [r[0], r]));
  let stocked = 0, totalBtl = 0;
  for (const r of csv) {
    if (!r.invId || r.closing <= 0) continue;
    const meta = invRows.get(r.invId) || CREATE_ITEMS.find(x => x.invId === r.invId && true) && { is_liquor: 1 };
    const liquor = meta ? (meta[3] ?? (CREATE_ITEMS.find(x => x.invId === r.invId)?.liquor)) : 0;
    if (liquor) {
      run('UPDATE inventory_items SET store_stock=0, counter_stock=?, current_stock=? WHERE id=?', [r.closing, r.closing, r.invId]);
      run(`INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reason, notes, created_at)
           VALUES (?,?,?,?,?,?)`, [r.invId, 'adjustment', r.closing, 'stock_set_tp', 'Opening count seeded (Apr-15 closing sheet)', STAMP]);
    } else {
      run('UPDATE inventory_items SET store_stock=?, counter_stock=0, current_stock=? WHERE id=?', [r.closing, r.closing, r.invId]);
      run(`INSERT INTO stock_movements (inventory_item_id, movement_type, quantity, reason, notes, created_at)
           VALUES (?,?,?,?,?,?)`, [r.invId, 'adjustment', r.closing, 'stock_set', 'Opening count seeded (Apr-15 closing sheet)', STAMP]);
    }
    stocked++; totalBtl += r.closing;
  }
  // clamp residual negatives (dev-test leftovers on rows the sheet shows at 0)
  run('UPDATE inventory_items SET counter_stock=0 WHERE counter_stock<0');
  run('UPDATE inventory_items SET store_stock=0 WHERE store_stock<0');
  run('UPDATE inventory_items SET current_stock=store_stock+counter_stock WHERE current_stock <> store_stock+counter_stock');

  // --- fix zero-price menu items via CSV rate ---
  const menuZero = q(db, 'SELECT id, name, inventory_item_id FROM menu_items WHERE (price=0 OR price IS NULL)');
  const rateByInv = new Map(csv.filter(r => r.invId && r.rate > 0).map(r => [r.invId, r.rate]));
  for (const [mid, mname, invId] of menuZero) {
    let rate = rateByInv.get(invId);
    if (!rate) {
      const { stem, size } = splitItem(mname);
      const row = csv.find(r => r.invId && splitItem(r.item).size === size && norm(r.item).includes(stem.slice(0, 5)));
      if (row) rate = row.rate;
    }
    if (rate) { run('UPDATE menu_items SET price=? WHERE id=?', [rate, mid]); report.priceFix.push(`${mname} -> ₹${rate}`); }
  }

  // --- client identity: swap users + name ---
  const uCols = q(cli, 'PRAGMA table_info(users)').map(r => r[1]);
  const cliUser = q(cli, `SELECT ${uCols.join(',')} FROM users ORDER BY id LIMIT 1`)[0];
  run('DELETE FROM users');
  const uObj = Object.fromEntries(uCols.map((c, i) => [c, cliUser[i]]));
  uObj.id = 1;
  const uks = uCols.filter(c => c !== 'id');
  run(`INSERT INTO users (id, ${uks.join(',')}) VALUES (1, ${uks.map(() => '?').join(',')})`, uks.map(c => uObj[c]));
  report.notes.push(`owner user: ${uObj.name} <${uObj.email}> role=${uObj.role}`);
  run("UPDATE settings SET value=? WHERE key='restaurant_name'", ['Hotel Rajdhani Bar and Restaurant']);

  // --- link beverage menu items to inventory ---
  const LINKS = { 'Water Bottle 1LTR': 227, 'Water Bottle 500ML': 108, 'Soda 250ML': 110, 'Soda 750ML': 226, 'Cold Drink 250ML': 109, 'Cold Drink 600ML': 225 };
  for (const [mn, invId] of Object.entries(LINKS)) {
    const hit = one(db, 'SELECT id FROM menu_items WHERE name=? AND inventory_item_id IS NULL', [mn]);
    if (hit) { run('UPDATE menu_items SET inventory_item_id=? WHERE id=?', [invId, hit]); report.notes.push(`linked menu '${mn}' -> inv ${invId}`); }
  }

  // --- purge dev test transactions (smoke-test bills/orders/movements from dev machine) ---
  for (const t of ['payments', 'bill_items', 'bills', 'order_items', 'orders', 'kot_items', 'kots', 'bar_order_items', 'bar_orders']) {
    try { run(`DELETE FROM ${t}`); report.notes.push(`purged ${t}`); } catch (e) { /* table may not exist */ }
  }
  run("DELETE FROM stock_movements WHERE movement_type='out'");
  try { run('DELETE FROM shifts'); report.notes.push('purged shifts'); } catch (e) { }
  report.notes.push('dev test transactions purged');

  // --- verify ---
  const final = {
    invItems: one(db, 'SELECT COUNT(*) FROM inventory_items'),
    liquor: one(db, 'SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1'),
    stockedItems: one(db, 'SELECT COUNT(*) FROM inventory_items WHERE current_stock>0'),
    liquorStock: one(db, 'SELECT ROUND(SUM(current_stock),1) FROM inventory_items WHERE is_liquor=1'),
    movements: one(db, 'SELECT COUNT(*) FROM stock_movements'),
    zeroPrice: one(db, 'SELECT COUNT(*) FROM menu_items WHERE price=0 OR price IS NULL'),
    users: one(db, 'SELECT COUNT(*) FROM users'),
    integrity: one(db, 'PRAGMA integrity_check'),
  };

  fs.writeFileSync(OUT_DB, Buffer.from(db.export()));
  db.close(); cli.close();

  console.log('=== APPLIED ===');
  console.log('stocked items:', stocked, '| total bottles:', totalBtl);
  console.log('created:', report.created.length ? report.created.join(' ; ') : 'none');
  console.log('price fixes:', report.priceFix.length ? report.priceFix.join(' ; ') : 'none');
  report.notes.forEach(n => console.log('note:', n));
  console.log('=== UNMATCHED CSV (needs client) ===');
  report.unmatched.forEach(u => console.log(' ', u));
  console.log('=== FINAL ===', JSON.stringify(final, null, 1));
  console.log('OUT:', OUT_DB);
})().catch(e => { console.log('ERR', e); });
