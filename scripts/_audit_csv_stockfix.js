// scripts/_audit_csv_stockfix.js — READ-ONLY audit of client backup DB vs Bar-Stock CSV.
const fs = require('fs');
const path = require('path');
const init = require('sql.js');

const DB_PATH = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794905287062.db';
const CSV_PATH = 'C:\\Users\\sachR\\Downloads\\HotelBarDost_Bar-Stock-2026-11-16.csv';
const OUT_PATH = path.join(__dirname, '_audit_csv_stockfix_out.json');

const norm = (s) => String(s || '')
  .toLowerCase()
  .replace(/[`'"]/g, "'")
  .replace(/[^a-z0-9 ]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// Extract size ml from a brand/size string like "Oaksmith Gold 90 ML (Pet)" or size col "180ml"
const mlOf = (s) => {
  const m = String(s || '').toLowerCase().match(/(\d{2,4})\s*ml/);
  return m ? Number(m[1]) : null;
};

const stripSize = (s) => String(s || '')
  .toLowerCase()
  .replace(/\d{2,4}\s*ml/g, ' ')
  .replace(/[\(\)\[\]]/g, ' ')
  .replace(/\bpet\b|\bbtl\b|\bbottle\b|\bglass\b|\bcan\b|\bpint\b/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

init().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB_PATH));
  const g = (s) => { const r = db.exec(s); return r.length ? r[0].values : []; };
  const one = (s) => { const v = g(s); return v.length ? v[0] : null; };

  const out = {};

  // ---- DB identity ----
  const kv = Object.fromEntries(g('SELECT key, value FROM settings'));
  out.identity = {
    restaurant_name: kv.restaurant_name,
    excise_district: kv.excise_district,
    schema_version: one("SELECT value FROM settings WHERE key='schema_version'")
      || one('PRAGMA user_version')?.[0],
    hide_non_tp: kv.hide_non_tp,
    pool_default_priority: kv.pool_default_priority,
    upi_id: kv.upi_id,
  };
  try { out.user_version = g('PRAGMA user_version')[0][0]; } catch (e) { out.user_version = 'ERR'; }

  out.tables = g("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").map(r => r[0]);

  out.counts = {
    inventory_items: one('SELECT COUNT(*) FROM inventory_items')?.[0],
    liquor_items: one('SELECT COUNT(*) FROM inventory_items WHERE is_liquor=1')?.[0],
    menu_items: one('SELECT COUNT(*) FROM menu_items')?.[0],
    categories: one('SELECT COUNT(*) FROM categories')?.[0],
    stock_movements: one('SELECT COUNT(*) FROM stock_movements')?.[0],
    bills: one('SELECT COUNT(*) FROM bills')?.[0],
    purchases: one('SELECT COUNT(*) FROM purchases')?.[0],
    suppliers: one('SELECT COUNT(*) FROM suppliers')?.[0],
    users: one('SELECT COUNT(*) FROM users')?.[0],
    tables_: one('SELECT COUNT(*) FROM tables')?.[0],
  };

  // inventory columns
  out.inv_cols = g('PRAGMA table_info(inventory_items)').map(r => r[1]);
  out.mov_cols = g('PRAGMA table_info(stock_movements)').map(r => r[1]);

  // liquor inventory rows (only select columns that exist on this schema)
  const wantCols = ['id', 'name', 'bottle_size_ml', 'store_stock', 'counter_stock', 'current_stock',
    'category', 'mrp', 'scm_item_code', 'excise_class', 'excise_origin'];
  const selCols = wantCols.filter(c => out.inv_cols.includes(c));
  const liq = g(`SELECT ${selCols.join(',')} FROM inventory_items WHERE is_liquor=1 ORDER BY name`);
  const ix = (name) => selCols.indexOf(name);
  out.liquor_items = liq.map(r => {
    const v = (c) => ix(c) >= 0 ? r[ix(c)] : null;
    return {
      id: v('id'), name: v('name'), size: v('bottle_size_ml'), store: v('store_stock'),
      counter: v('counter_stock'), current: v('current_stock'), cat: v('category'),
      mrp: v('mrp'), scm: v('scm_item_code'), cls: v('excise_class'), origin: v('excise_origin'),
    };
  });
  out.liquor_totals = {
    items: liq.length,
    store: +out.liquor_items.reduce((a, r) => a + (+r.store || 0), 0).toFixed(2),
    counter: +out.liquor_items.reduce((a, r) => a + (+r.counter || 0), 0).toFixed(2),
    current: +out.liquor_items.reduce((a, r) => a + (+r.current || 0), 0).toFixed(2),
  };
  out.nonzero_items = out.liquor_items.filter(r => (+r.store !== 0 || +r.counter !== 0)).length;

  // movement reason distribution (pool markers?)
  out.mov_reasons = g(`SELECT COALESCE(reason,'(null)'), COUNT(*) FROM stock_movements GROUP BY 1 ORDER BY 2 DESC`);

  // ---- CSV parse ----
  const lines = fs.readFileSync(CSV_PATH, 'utf8').split(/\r?\n/).filter(l => l.trim());
  const header = lines[0].split(',');
  out.csv_header = header;
  const rows = [];
  for (const ln of lines.slice(1)) {
    // naive split OK — no quoted commas seen in data
    const c = ln.split(',');
    if (c.length < 7) { rows.push({ _bad: ln }); continue; }
    const num = (v) => { const n = parseFloat(String(v || '').trim()); return isNaN(n) ? 0 : n; };
    rows.push({
      brand: c[0].trim(),
      category: (c[1] || '').trim(),
      size: (c[2] || '').trim(),
      tpCounter: num(c[3]),
      tpGodown: num(c[4]),
      ntpCounter: num(c[5]),
      ntpGodown: num(c[6]),
      adjustment: num(c[7]),
    });
  }
  out.csv_rows = rows.length;
  out.csv_bad = rows.filter(r => r._bad);
  const csvGood = rows.filter(r => !r._bad);
  out.csv_nonzero = csvGood.filter(r => r.tpCounter || r.tpGodown || r.ntpCounter || r.ntpGodown || r.adjustment).length;
  out.csv_categories = [...new Set(csvGood.map(r => r.category))];

  // ---- cross-match ----
  // key: normalized name-without-size + ml size. Try both explicit size col and name-parse.
  const byKey = new Map();
  for (const it of out.liquor_items) {
    const stem = stripSize(it.name);
    const sz = it.size || mlOf(it.name);
    const k = stem + '|' + (sz || '?');
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(it);
  }
  const matched = [], missing = [];
  for (const r of csvGood) {
    const stem = stripSize(r.brand);
    const sz = mlOf(r.size) || mlOf(r.brand);
    const cands = byKey.get(stem + '|' + (sz || '?')) || [];
    if (cands.length) matched.push({ csv: r, items: cands });
    else missing.push(r);
  }
  // DB liquor items not referenced by any CSV row
  const csvKeys = new Set(csvGood.map(r => stripSize(r.brand) + '|' + (mlOf(r.size) || mlOf(r.brand) || '?')));
  const extra = out.liquor_items.filter(it => !csvKeys.has(stripSize(it.name) + '|' + (it.size || mlOf(it.name) || '?')));
  const extraWithStock = extra.filter(e => (+e.store !== 0 || +e.counter !== 0));

  out.match = {
    csv_rows: csvGood.length,
    matched_rows: matched.length,
    matched_multi_item_rows: matched.filter(m => m.items.length > 1).length,
    missing_rows: missing.length,
    missing_list: missing.map(r => `${r.brand} [${r.category}/${r.size}]`),
    db_liquor_not_in_csv: extra.length,
    db_liquor_not_in_csv_with_stock: extraWithStock.length,
    extra_with_stock_list: extraWithStock.map(e => `${e.name} (${e.size}ml) store=${e.store} counter=${e.counter}`),
    extra_no_stock_list: extra.filter(e => +e.store === 0 && +e.counter === 0).map(e => `${e.name} (${e.size}ml)`),
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2));

  // console summary
  console.log('=== IDENTITY ===');
  console.log(JSON.stringify(out.identity, null, 2));
  console.log('user_version:', out.user_version);
  console.log('=== COUNTS ===', JSON.stringify(out.counts));
  console.log('=== LIQUOR ===', JSON.stringify(out.liquor_totals), 'nonzero:', out.nonzero_items);
  console.log('=== MOV REASONS ==='); out.mov_reasons.forEach(r => console.log(' ', r[0], '=', r[1]));
  console.log('=== CSV === rows:', out.csv_rows, 'bad:', out.csv_bad.length, 'nonzero:', out.csv_nonzero);
  console.log('csv categories:', out.csv_categories.join(' | '));
  console.log('=== MATCH ===');
  console.log('matched:', out.match.matched_rows, '/', out.match.csv_rows, ' multi:', out.match.matched_multi_item_rows);
  console.log('MISSING (csv not in DB):', out.match.missing_rows);
  out.match.missing_list.forEach(s => console.log('  -', s));
  console.log('EXTRA liquor items in DB w/ STOCK:', out.match.db_liquor_not_in_csv_with_stock);
  out.match.extra_with_stock_list.forEach(s => console.log('  +', s));
  console.log('EXTRA liquor items in DB no stock:', out.match.db_liquor_not_in_csv - out.match.db_liquor_not_in_csv_with_stock);
  out.match.extra_no_stock_list.forEach(s => console.log('  .', s));
  console.log('Wrote', OUT_PATH);
}).catch(e => { console.error('FATAL', e); process.exit(1); });
