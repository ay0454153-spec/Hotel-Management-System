// AUDIT ONLY — sarovar live DB: where do area-wise rates live, and do AC/Hut/Parcel
// values exist for the items the user complained about? Read-only.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dbPath = path.join(process.env.APPDATA, 'samindra', 'clients', 'sarovar', 'samindra.db');
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(dbPath));

  const q = (sql) => {
    const r = db.exec(sql);
    return r[0] ? { cols: r[0].columns, rows: r[0].values } : { cols: [], rows: [] };
  };

  // 1) Schema surface
  const mi = db.exec("PRAGMA table_info(menu_items)")[0].values.map(v => v[1]);
  console.log('== menu_items cols ==\n' + mi.join(', '));
  const mip = db.exec("PRAGMA table_info(menu_item_prices)");
  if (mip[0]) {
    console.log('\n== menu_item_prices cols ==\n' + mip[0].values.map(v => v[1]).join(', '));
  } else {
    console.log('\n== menu_item_prices: NO TABLE ==');
  }
  const tcols = db.exec("PRAGMA table_info(tables)")[0].values.map(v => v[1]);
  console.log('\n== tables cols ==\n' + tcols.join(', '));
  const ar = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%rate%' OR name LIKE '%area%' OR name LIKE '%price%' OR name LIKE '%tier%')");
  console.log('\n== rate/area/price/tier tables ==\n' + JSON.stringify((ar[0]?.values || []).flat()));

  // 2) Tables → areas/floors (what does the AC tile carry?)
  const tab = q("SELECT id, table_number, floor_name, ledger FROM tables LIMIT 60");
  console.log('\n== tables sample (id, no, floor_name, ledger) ==');
  for (const r of tab.rows) console.log(r.join(' | '));

  // 3) The item from the screenshot
  const item = q("SELECT id, name, price, category FROM menu_items WHERE name LIKE '%All Seasons 750%' LIMIT 5");
  console.log('\n== All Seasons 750* rows (id, name, price, category) ==');
  for (const r of item.rows) console.log(r.join(' | '));
  if (item.rows.length === 0) {
    const i2 = q("SELECT id, name, price, category FROM menu_items WHERE name LIKE '%All Seasons%' LIMIT 10");
    for (const r of i2.rows) console.log(r.join(' | '));
  }

  // 4) menu_item_prices rows for that item + tier names seen
  const tiers = q("SELECT DISTINCT tier, COUNT(*) FROM menu_item_prices GROUP BY tier LIMIT 30");
  console.log('\n== menu_item_prices distinct tiers ==');
  for (const r of tiers.rows) console.log(r.join(' = '));
  const tierRows = q(
    "SELECT mp.menu_item_id, mi.name, mp.tier, mp.price FROM menu_item_prices mp " +
    "JOIN menu_items mi ON mi.id = mp.menu_item_id WHERE mi.name LIKE '%All Seasons%' LIMIT 30"
  );
  console.log('\n== menu_item_prices rows for All Seasons ==');
  for (const r of tierRows.rows) console.log(r.join(' | '));
  const counts = q("SELECT COUNT(*), COUNT(DISTINCT menu_item_id) FROM menu_item_prices");
  console.log('\nmenu_item_prices: ' + counts.rows.map(r => r.join(' rows / ')) + ' items');

  // 5) Any settings/keys hinting at tier mapping
  const st = q("SELECT key, value FROM settings WHERE key LIKE '%tier%' OR key LIKE '%area%' OR key LIKE '%rate%' OR key LIKE '%price_mode%' OR key LIKE '%price_display%'");
  console.log('\n== settings hints ==');
  for (const r of st.rows) console.log(r[0] + ' = ' + r[1]);

  // 6) Cart evidence — the two lines in the screenshot
  const cart = q(
    "SELECT mi.id, mi.name, mi.price, " +
    "MAX(CASE WHEN mp.tier='ac' THEN mp.price END) AS ac, " +
    "MAX(CASE WHEN mp.tier='parcel' THEN mp.price END) AS parcel, " +
    "MAX(CASE WHEN mp.tier='counter' THEN mp.price END) AS counter, " +
    "MAX(CASE WHEN mp.tier='mrp' THEN mp.price END) AS mrp " +
    "FROM menu_items mi LEFT JOIN menu_item_prices mp ON mp.menu_item_id = mi.id " +
    "WHERE mi.name LIKE '%Rs 180%' OR mi.name LIKE '%Glenwalk 1l 180%' GROUP BY mi.id"
  );
  console.log('\n== cart items: base vs ac/parcel/counter/mrp ==');
  console.log(cart.cols.join(' | '));
  for (const r of cart.rows) console.log(r.join(' | '));

  // 7) Order items on AC tables today — what unit_price actually landed?
  const oi = q(
    "SELECT o.id, t.table_number, t.floor_name, oi.item_name, oi.unit_price, mi.price AS base, " +
    "MAX(CASE WHEN mp.tier='ac' THEN mp.price END) AS ac_rate, o.created_at " +
    "FROM order_items oi JOIN orders o ON o.id = oi.order_id " +
    "LEFT JOIN tables t ON t.id = o.table_id " +
    "LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id " +
    "LEFT JOIN menu_item_prices mp ON mp.menu_item_id = oi.menu_item_id " +
    "WHERE o.created_at >= date('now','-3 days') AND t.floor_name IN ('AC','Hut') " +
    "GROUP BY oi.id ORDER BY o.created_at DESC LIMIT 20"
  );
  console.log('\n== recent AC/Hut order items: unit_price vs base vs ac_rate ==');
  console.log(oi.cols.join(' | '));
  for (const r of oi.rows) console.log(r.join(' | '));

  // 7b) Order 13 (the AC2 order in the screenshot) — type, bills, provenance
  const ocols = db.exec("PRAGMA table_info(orders)")[0].values.map(v => v[1]);
  console.log('\n== orders cols ==\n' + ocols.join(', '));
  const o13 = q("SELECT * FROM orders WHERE id = 13");
  console.log('\n== order 13 ==\n' + o13.cols.join(' | ') + '\n' + o13.rows.map(r => r.join(' | ')).join('\n'));
  const bcols = db.exec("PRAGMA table_info(bills)")[0].values.map(v => v[1]);
  const otype = q("SELECT o.id, o.order_type, t.table_number, t.floor_name, COUNT(*) n, MIN(o.created_at), MAX(o.created_at) " +
    "FROM orders o LEFT JOIN tables t ON t.id=o.table_id GROUP BY o.order_type");
  console.log('\n== orders by type ==');
  console.log(otype.cols.join(' | '));
  for (const r of otype.rows) console.log(r.join(' | '));

  // 7c) Raw order_items for order 13 — which menu_item_id, override flags?
  const oic = db.exec("PRAGMA table_info(order_items)")[0].values.map(v => v[1]);
  console.log('\n== order_items cols ==\n' + oic.join(', '));
  const oi13 = q("SELECT * FROM order_items WHERE order_id = 13");
  console.log('\n== order_items rows for order 13 ==\n' + oi13.cols.join(' | '));
  for (const r of oi13.rows) console.log(r.join(' | '));
  const rs180 = q("SELECT mi.id, mi.name, mi.price, mp.tier, mp.price FROM menu_items mi " +
    "LEFT JOIN menu_item_prices mp ON mp.menu_item_id=mi.id WHERE mi.name LIKE '%Rs 180%' OR mi.id IN (SELECT menu_item_id FROM order_items WHERE order_id=13)");
  console.log('\n== menu_items + tiers for order-13 lines ==');
  for (const r of rs180.rows) console.log(r.join(' | '));

  // 7d) All open orders on table 12 + bill linkage
  const oT = q("SELECT o.id, o.status, o.order_type, o.table_id, o.opened_shift_id, o.created_at, " +
    "(SELECT COUNT(*) FROM order_items oi WHERE oi.order_id=o.id) AS n_items, " +
    "(SELECT b.bill_number FROM bills b WHERE b.order_id=o.id ORDER BY b.id DESC LIMIT 1) AS bill " +
    "FROM orders o ORDER BY o.id DESC LIMIT 15");
  console.log('\n== last 15 orders ==');
  console.log(oT.cols.join(' | '));
  for (const r of oT.rows) console.log(r.join(' | '));
  const parcels = q("SELECT oi.id, o.id AS ord, o.order_type, t.table_number, oi.item_name, oi.unit_price, mp.tier, mp.price " +
    "FROM order_items oi JOIN orders o ON o.id=oi.order_id " +
    "LEFT JOIN tables t ON t.id=o.table_id " +
    "JOIN menu_item_prices mp ON mp.menu_item_id=oi.menu_item_id AND mp.price=oi.unit_price AND mp.tier='parcel' " +
    "WHERE o.order_type='dine_in' AND t.floor_name IS NOT NULL AND t.floor_name NOT IN (SELECT json_each.key || '' FROM json_each('{}')) " +
    "LIMIT 30");
  console.log('\n== dine_in lines billed at parcel tier ==');
  console.log(parcels.cols.join(' | '));
  for (const r of parcels.rows) console.log(r.join(' | '));

  // 7e) FULL AUDIT — replay chargePrice for every order_items row.
  // Expected = mrp (if mrpMode & mrp tier>0) else area-tier price else base.
  const mapRows = q("SELECT value FROM settings WHERE key='area_price_map'").rows;
  const floorMap = JSON.parse((mapRows[0] && mapRows[0][0]) || '{}');
  const mrpMode = (q("SELECT value FROM settings WHERE key='price_display_mode'").rows[0] || [])[0] === 'mrp';
  const tiersByItem = {};
  for (const r of q('SELECT menu_item_id, tier, price FROM menu_item_prices').rows) {
    (tiersByItem[r[0]] ||= {})[r[1]] = Number(r[2]);
  }
  const baseByItem = {};
  for (const r of q('SELECT id, price, name FROM menu_items').rows) baseByItem[r[0]] = { price: Number(r[1]), name: r[2] };
  const lines = q("SELECT oi.id, oi.order_id, oi.menu_item_id, oi.item_name, oi.quantity, oi.unit_price, " +
    "o.order_type, t.floor_name, t.table_number, o.status, o.created_at, " +
    "oi.price_overridden, oi.original_price " +
    "FROM order_items oi JOIN orders o ON o.id=oi.order_id LEFT JOIN tables t ON t.id=o.table_id " +
    "WHERE o.status NOT IN ('cancelled')").rows;
  console.log('\n== ALL LINES vs expected tier price ==');
  let ok = 0, bad = 0;
  const badRows = [];
  for (const [id, ord, mi, name, qty, up, otype, floor, tbl, st, cat, ovr, origP] of lines) {
    const t = tiersByItem[mi] || {};
    const base = (baseByItem[mi] || {}).price;
    const ot = (otype === 'takeaway' || otype === 'delivery') ? 'parcel' : (floorMap[floor] || '');
    let exp = null;
    if (mrpMode && t.mrp > 0) exp = t.mrp;
    else if (ot && t[ot] > 0) exp = t[ot];
    else exp = base;
    if (Number(up) === Number(exp)) { ok++; continue; }
    bad++;
    badRows.push(`ord ${ord} (${st} ${otype} ${tbl || '-'}:${floor || '-'}) ${name} x${qty} billed ${up} | expected ${exp} (${ot || 'base'}) | ovr=${ovr} orig=${origP} | all tiers ${JSON.stringify(t)} | base ${base}`);
  }
  console.log(`ok=${ok} mismatch=${bad} of ${lines.length} lines`);
  for (const r of badRows) console.log('  ' + r);

  // 8) Are there tiers 'ac1'/'home_delivery' referenced anywhere?
  const ac1 = q("SELECT mi.name, mp.tier, mp.price FROM menu_item_prices mp JOIN menu_items mi ON mi.id=mp.menu_item_id WHERE mp.tier IN ('ac1','home_delivery') AND mi.name LIKE '%All Seasons%' LIMIT 10");
  console.log('\n== ac1/home_delivery samples ==');
  for (const r of ac1.rows) console.log(r.join(' | '));

  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
