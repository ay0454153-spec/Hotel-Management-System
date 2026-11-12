// Verify area-pricing fixes against the live sarovar DB (read-only).
// Tests the REAL tierForContext from bundled posUtils + replicates the fixed
// mobile priceFor, then replays every order line to show expected vs billed.
const fs = require('fs'), path = require('path'), os = require('os');
const initSqlJs = require('sql.js');
const { tierForContext, chargePrice } = require('./_posUtils.cjs');

const dbPath = path.join(os.homedir(), 'AppData', 'Roaming', 'samindra', 'clients', 'sarovar', 'samindra.db');
let pass = 0, fail = 0;
const ck = (name, got, want) => { const ok = got === want; console.log((ok ? 'PASS' : 'FAIL') + ` ${name} → ${got} (want ${want})`); ok ? pass++ : fail++; };

initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(dbPath));
  const q = s => { const r = db.exec(s); return r.length ? r[0].values : [] };
  const settings = {};
  for (const r of q("SELECT key, value FROM settings")) settings[r[0]] = r[1];
  const tiers = {};
  for (const r of q('SELECT menu_item_id, tier, price FROM menu_item_prices')) (tiers[r[0]] ||= {})[r[1]] = Number(r[2]);
  const items = {};
  for (const r of q('SELECT id, name, price FROM menu_items')) items[r[0]] = { id: r[0], name: r[1], price: Number(r[2]) };
  const mrpMode = settings.price_display_mode === 'mrp';

  // --- tierForContext: floor must ALWAYS win over stale quickType ---
  ck('AC floor, no quick', tierForContext('AC', null, settings), 'ac');
  ck('AC floor + STALE takeaway (bug case)', tierForContext('AC', 'takeaway', settings), 'ac');
  ck('Counter floor + STALE delivery', tierForContext('Counter', 'delivery', settings), 'counter');
  ck('no floor, takeaway', tierForContext('', 'takeaway', settings), 'parcel');
  ck('no floor, delivery', tierForContext(null, 'delivery', settings), 'parcel');
  ck('no floor, no quick', tierForContext('', null, settings), '');
  ck('Hut floor', tierForContext('Hut', null, settings), 'hut');
  ck('unmapped floor', tierForContext('Nope', null, settings), '');

  // --- chargePrice on the two real items ---
  const rs180 = items[203], glen = items[912];
  const t203 = tiers[203], t912 = tiers[912];
  ck('Rs180 @AC', chargePrice(rs180, tiers, mrpMode, tierForContext('AC', null, settings)), 390);
  ck('Rs180 @AC (stale takeaway)', chargePrice(rs180, tiers, mrpMode, tierForContext('AC', 'takeaway', settings)), 390);
  ck('Rs180 @parcel', chargePrice(rs180, tiers, mrpMode, tierForContext('', 'takeaway', settings)), 330);
  ck('Rs180 @Counter', chargePrice(rs180, tiers, mrpMode, tierForContext('Counter', null, settings)), 350);
  ck('Glenwalk @AC', chargePrice(glen, tiers, mrpMode, tierForContext('AC', null, settings)), 720);
  ck('Glenwalk @parcel', chargePrice(glen, tiers, mrpMode, tierForContext('', 'takeaway', settings)), 650);
  ck('Glenwalk @AC (stale delivery)', chargePrice(glen, tiers, mrpMode, tierForContext('AC', 'delivery', settings)), 720);

  // --- mobile priceFor parity (replicated fixed logic) ---
  const tables = {};
  for (const r of q('SELECT id, floor_name FROM tables')) tables[r[0]] = r[1];
  const mobPrice = (item, tableId) => {
    const t = tiers[item.id] || {};
    if (mrpMode && t.mrp > 0) return t.mrp;
    const floor = tables[tableId];
    const tier = floor ? (JSON.parse(settings.area_price_map || '{}')[floor] || '') : 'parcel';
    if (tier && t[tier] > 0) return t[tier];
    return Number(item.price) || 0;
  };
  ck('mobile Rs180 @quick (tableId 0)', mobPrice(rs180, 0), 330);
  ck('mobile Rs180 @AC2 (id 12)', mobPrice(rs180, 12), 390);
  ck('mobile Pipers8y180 @quick (was base 1100 bug)', mobPrice(items[q("SELECT menu_item_id FROM order_items WHERE order_id=9 LIMIT 1")[0][0]], 0), 1020);
  ck('mobile Glenwalk @AC2', mobPrice(glen, 12), 720);

  // --- replay: what WOULD new lines bill at now, per context ---
  const lines = q("SELECT oi.unit_price, oi.menu_item_id, oi.item_name, o.order_type, t.floor_name FROM order_items oi JOIN orders o ON o.id=oi.order_id LEFT JOIN tables t ON t.id=o.table_id WHERE o.status NOT IN ('cancelled') AND oi.price_overridden=0");
  let mism = 0;
  for (const [up, mi, name, otype, floor] of lines) {
    const quick = (otype === 'takeaway' || otype === 'delivery') ? 'takeaway' : null;
    const exp = chargePrice(items[mi] || { id: mi, price: 0 }, tiers, mrpMode, tierForContext(floor, quick, settings));
    if (Number(up) !== exp) { mism++; console.log(`  still-mismatch: ${name} on ${floor || otype} billed ${up} vs correct ${exp}`); }
  }
  console.log(`non-override lines: ${lines.length}, still mismatched (historical, stored): ${mism}`);
  console.log(`\n${pass} PASS, ${fail} FAIL`);
  db.close();
}).catch(e => { console.error('ERR', e); process.exit(1) });
