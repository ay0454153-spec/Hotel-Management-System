// E2E read-only pricing audit — sarovar live DB. No writes.
// Covers: tier coverage, floor→map gaps, replay of every priced line,
// quick-order/parcel paths, MRP-mode coverage, bill vs order consistency.
const fs = require('fs'), path = require('path'), os = require('os');
const initSqlJs = require('sql.js');
const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = (s, label) => {
    try { const r = db.exec(s); return { cols: r.length ? r[0].columns : [], rows: r.length ? r[0].values : [] } }
    catch (e) { return { cols: [], rows: [], err: e.message } }
  };
  const one = s => (q(s).rows[0] || []);

  const settings = {};
  for (const r of q("SELECT key,value FROM settings").rows) settings[r[0]] = r[1];
  const floorMap = JSON.parse(settings.area_price_map || '{}');
  const mrpMode = settings.price_display_mode === 'mrp';
  console.log(`price_display_mode=${settings.price_display_mode} | area_price_map=${settings.area_price_map}`);

  // ============ A. FLOOR COVERAGE ============
  console.log('\n== A. table floors vs area_price_map ==');
  const floors = q("SELECT DISTINCT floor_name, COUNT(*) n FROM tables WHERE merged_into IS NULL OR merged_into='' GROUP BY floor_name");
  const mapKeys = new Set(Object.keys(floorMap));
  for (const [f, n] of floors.rows) {
    console.log(`  floor '${f}' (${n} tables) → ${mapKeys.has(f) ? 'tier ' + floorMap[f] : '** UNMAPPED → base price **'}`);
  }
  for (const k of mapKeys) if (!floors.rows.some(r => r[0] === k)) console.log(`  map key '${k}' → ${floorMap[k]} (no floor uses it — dead key)`);

  // ============ B. TIER COVERAGE ============
  console.log('\n== B. tier coverage across menu items ==');
  const totalItems = one("SELECT COUNT(*) FROM menu_items WHERE is_available=1")[0];
  console.log(`  available menu items: ${totalItems}`);
  const tierCounts = q("SELECT tier, COUNT(*) n, SUM(CASE WHEN price IS NULL OR price<=0 THEN 1 ELSE 0 END) zero FROM menu_item_prices GROUP BY tier ORDER BY tier");
  for (const [t, n, z] of tierCounts.rows) console.log(`  tier '${t}': ${n} rows, ${z} zero/NULL`);
  const noTiers = q("SELECT COUNT(*) FROM menu_items mi WHERE mi.is_available=1 AND NOT EXISTS (SELECT 1 FROM menu_item_prices mp WHERE mp.menu_item_id=mi.id)");
  console.log(`  items with NO tier rows at all (base price everywhere): ${noTiers.rows[0][0]}`);
  const missAc = q(`SELECT COUNT(*) FROM menu_items mi WHERE mi.is_available=1 AND NOT EXISTS (SELECT 1 FROM menu_item_prices mp WHERE mp.menu_item_id=mi.id AND mp.tier='ac' AND mp.price>0)`);
  const missParcel = q(`SELECT COUNT(*) FROM menu_items mi WHERE mi.is_available=1 AND NOT EXISTS (SELECT 1 FROM menu_item_prices mp WHERE mp.menu_item_id=mi.id AND mp.tier='parcel' AND mp.price>0)`);
  const missMrp = q(`SELECT COUNT(*) FROM menu_items mi JOIN inventory_items ii ON mi.inventory_item_id=ii.id WHERE mi.is_available=1 AND ii.is_liquor=1 AND (mi.peg_size_ml IS NULL OR mi.peg_size_ml=0) AND NOT EXISTS (SELECT 1 FROM menu_item_prices mp WHERE mp.menu_item_id=mi.id AND mp.tier='mrp' AND mp.price>0)`);
  console.log(`  items missing 'ac' tier (>0): ${missAc.rows[0][0]}  → falls back to base on AC`);
  console.log(`  items missing 'parcel' tier: ${missParcel.rows[0][0]}  → falls back to base on takeaway`);
  console.log(`  sealed liquor missing 'mrp' tier: ${missMrp.rows[0][0]}  → falls to area tier under mrp mode`);
  const noParcel = q(`SELECT mi.id, mi.name, mi.price FROM menu_items mi WHERE mi.is_available=1 AND NOT EXISTS (SELECT 1 FROM menu_item_prices mp WHERE mp.menu_item_id=mi.id AND mp.tier='parcel' AND mp.price>0)`);
  for (const r of noParcel.rows) console.log(`    → no parcel tier: id ${r[0]} '${r[1]}' base ${r[2]}`);

  // ============ C. REPLAY every priced line with FIXED logic ============
  console.log('\n== C. replay all order_items vs FIXED expected price ==');
  const tiers = {};
  for (const r of q('SELECT menu_item_id,tier,price FROM menu_item_prices').rows) (tiers[r[0]] ||= {})[r[1]] = Number(r[2]);
  const base = {};
  for (const r of q('SELECT id,price FROM menu_items').rows) base[r[0]] = Number(r[1]);
  const chargePrice = (mi, floor, quick) => {
    const t = tiers[mi] || {};
    if (mrpMode && t.mrp > 0) return t.mrp;
    const ot = floor ? (floorMap[floor] || '') : (quick ? 'parcel' : '');
    if (ot && t[ot] > 0) return t[ot];
    return base[mi];
  };
  const lines = q("SELECT oi.id,oi.order_id,oi.menu_item_id,oi.item_name,oi.quantity,oi.unit_price,oi.price_overridden,o.order_type,t.floor_name,o.status FROM order_items oi JOIN orders o ON o.id=oi.order_id LEFT JOIN tables t ON t.id=o.table_id WHERE o.status NOT IN ('cancelled')");
  let ok = 0, ovr = 0, wrong = [];
  for (const [id, ord, mi, name, qty, up, po, otype, floor, st] of lines.rows) {
    if (po) { ovr++; continue }
    const quick = (otype === 'takeaway' || otype === 'delivery');
    // FIXED rule: floor wins over quick
    const exp = chargePrice(mi, floor || null, quick);
    if (Number(up) === exp) ok++;
    else wrong.push(`  ord ${ord} ${st}/${otype}/${floor || '-'}: ${name} billed ${up} → correct ${exp} (${floor ? floorMap[floor] || 'base' : 'parcel'})`);
  }
  console.log(`  lines: ${lines.rows.length} | correct ${ok} | manual-override ${ovr} | mispriced ${wrong.length}`);
  for (const w of wrong) console.log(w);

  // ============ D. STANDALONE tickets (KOT/BOT not tied to orders) ============
  console.log('\n== D. ticket-level prices (kot_items / bar_order_items) ==');
  const ti = q("SELECT 'kot' k, id, item_name, quantity, unit_price FROM kot_items UNION ALL SELECT 'bot', id, item_name, quantity, unit_price FROM bar_order_items", 't');
  if (ti.err) console.log('  (ticket tables differ: ' + ti.err + ')');
  else {
    let tMism = 0, tN = 0;
    for (const [k, id, name, qty, up] of ti.rows) { tN++; }
    console.log(`  ticket item rows: ${tN} (informational — priced at send time from order/cart)`);
  }

  // ============ E. BILL consistency ============
  console.log('\n== E. bills vs order_items ==');
  const bc = db.exec('PRAGMA table_info(bills)')[0].values.map(v => v[1]);
  console.log('  bills cols: ' + bc.join(', '));
  const totCol = bc.includes('total') ? 'b.total' : (bc.includes('grand_total') ? 'b.grand_total' : 'NULL');
  const numCol = bc.includes('bill_number') ? 'b.bill_number' : 'b.id';
  const voidCol = bc.includes('is_voided') ? 'b.is_voided' : 'NULL';
  const bills = q(`SELECT b.id, ${numCol}, b.order_id, ${totCol} tot,
      (SELECT COALESCE(SUM(oi.quantity*oi.unit_price),0) FROM order_items oi WHERE oi.order_id=b.order_id) items_total,
      ${voidCol} voided, b.subtotal FROM bills b ORDER BY b.id`);
  if (bills.err) console.log('  ERR ' + bills.err);
  console.log('  id | bill | order | total | items_total | voided | subtotal');
  for (const r of bills.rows) console.log('  ' + r.join(' | '));

  // ============ F. quick-order (takeaway) sample expectations ============
  console.log('\n== F. spot-check prices per context (Rs 180 / Glenwalk / Pipers 8y 180) ==');
  for (const [mi, floor] of [[203,'AC'],[203,'Counter'],[203,null],[912,'AC'],[912,null]]) {
    const it = one(`SELECT name FROM menu_items WHERE id=${mi}`)[0];
    console.log(`  ${it} @${floor || 'quick/parcel'} → ${chargePrice(mi, floor, !floor)}`);
  }
  db.close();
  console.log('\nAUDIT DONE');
}).catch(e => { console.error('ERR', e); process.exit(1) });
