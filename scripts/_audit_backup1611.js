// Audit hotelbardost-backup_16-11.db + compare_1.xls — read-only
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const XLSX = require('xlsx');

const DBP = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup_16-11.db';
const XLS = 'C:\\Users\\sachR\\Downloads\\compare_1.xls';

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const q = (sql, p = []) => { const s = db.prepare(sql); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  const one = (sql, p = []) => q(sql, p)[0] || null;

  const out = {};
  out.settings = q(`SELECT key,value FROM settings WHERE key IN ('restaurant_name','restaurant_address','excise_district','upi_id','activation_key','setup_complete','hide_non_tp','pool_default_priority')`);
  out.schema_version = one(`SELECT MAX(version) v FROM schema_version`) || one(`SELECT MAX(version) v FROM schema_migrations`);
  out.counts = {};
  for (const t of ['menu_items','inventory_items','categories','tables','suppliers','users','bills','orders','stock_movements','purchases','purchase_items','menu_item_prices','daily_register_items','sales_returns']) {
    try { out.counts[t] = one(`SELECT COUNT(*) c FROM ${t}`).c; } catch (e) { out.counts[t] = 'NO TABLE'; }
  }
  // stock position
  out.stockTotals = one(`SELECT COUNT(*) items, ROUND(SUM(store_stock),1) store, ROUND(SUM(counter_stock),1) counter, ROUND(SUM(current_stock),1) cur, SUM(CASE WHEN ABS(current_stock-(store_stock+counter_stock))>0.001 THEN 1 ELSE 0 END) mirrorMismatch FROM inventory_items`);
  out.stockNeg = one(`SELECT SUM(CASE WHEN store_stock<0 THEN 1 ELSE 0 END) negStore, SUM(CASE WHEN counter_stock<0 THEN 1 ELSE 0 END) negCounter, SUM(CASE WHEN current_stock<0 THEN 1 ELSE 0 END) negCur FROM inventory_items`);
  // movement date range + reasons
  out.movRange = one(`SELECT MIN(created_at) first, MAX(created_at) last, COUNT(*) n FROM stock_movements`);
  out.movReasons = q(`SELECT reason, COUNT(*) n, ROUND(SUM(CASE WHEN movement_type='in' THEN quantity ELSE -quantity END),1) netQty FROM stock_movements GROUP BY reason ORDER BY n DESC`);
  out.billRange = one(`SELECT MIN(date(COALESCE(billed_at,paid_at))) first, MAX(date(COALESCE(billed_at,paid_at))) last, COUNT(*) n FROM bills`);
  // items with stock
  out.itemsWithStock = q(`SELECT id,name,category,bottle_size_ml,unit,store_stock,counter_stock,current_stock,mrp,cost_per_unit FROM inventory_items WHERE ABS(store_stock)>0.001 OR ABS(counter_stock)>0.001 ORDER BY category,name`);
  fs.writeFileSync(path.join(__dirname, '_audit_backup1611_db.json'), JSON.stringify(out, null, 2));

  // XLS dump
  const wb = XLSX.readFile(XLS);
  const xo = { sheets: wb.SheetNames };
  for (const sn of wb.SheetNames) {
    const ws = wb.Sheets[sn];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    xo[sn] = { nRows: rows.length, head: rows.slice(0, 8), tail: rows.slice(-4) };
    fs.writeFileSync(path.join(__dirname, `_audit_compare1_${sn.replace(/[^\w]/g,'_')}.json`), JSON.stringify(rows, null, 1));
  }
  fs.writeFileSync(path.join(__dirname, '_audit_compare1_overview.json'), JSON.stringify(xo, null, 2));
  console.log('DB audit -> _audit_backup1611_db.json');
  console.log('XLS sheets:', xo.sheets.map(s => `${s}(${xo[s].nRows}r)`).join(', '));
  console.log('Settings:', JSON.stringify(out.settings));
  console.log('Schema:', JSON.stringify(out.schema_version), 'Counts:', JSON.stringify(out.counts));
  console.log('Stock:', JSON.stringify(out.stockTotals), 'Neg:', JSON.stringify(out.stockNeg));
  console.log('ItemsWithStock:', out.itemsWithStock.length);
})().catch(e => { console.error(e); process.exit(1); });
