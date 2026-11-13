// READ-ONLY audit: did the wipe remove anything the client build still needs?
// Compare original backup vs patched client file — tables emptied + logical refs.
const fs = require('fs');
const initSqlJs = require('sql.js');
const ORIG = 'C:\\Users\\sachR\\Downloads\\hotelbardost-backup-1794577716763.db';
const NEW = 'C:\\Users\\sachR\\Downloads\\Hotel_Deepali_forClient\\samindra.db';
initSqlJs().then(SQL => {
  const o = new SQL.Database(fs.readFileSync(ORIG));
  const n = new SQL.Database(fs.readFileSync(NEW));
  const all = (db, s, p = []) => { const st = db.prepare(s); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };
  const oT = {}; all(o, "SELECT name FROM sqlite_master WHERE type='table'").forEach(t => { oT[t.name] = all(o, `SELECT COUNT(*) n FROM ${t.name}`)[0].n; });
  const nT = {}; all(n, "SELECT name FROM sqlite_master WHERE type='table'").forEach(t => { nT[t.name] = all(n, `SELECT COUNT(*) n FROM ${t.name}`)[0].n; });
  console.log('=== tables nonzero->0 (wiped) ===');
  Object.keys(oT).forEach(t => { if (oT[t] > 0 && (nT[t] || 0) === 0) console.log(`  ${t}: ${oT[t]} -> 0`); });
  console.log('=== tables in orig missing in new ===');
  Object.keys(oT).forEach(t => { if (!(t in nT)) console.log(' ', t); });
  // sequence/counter-shaped tables: need seed rows?
  console.log('=== sequence/config-ish tables in new ===');
  Object.keys(nT).filter(t => /seq|counter|period|device|prefix|config|register/i.test(t)).forEach(t => console.log(`  ${t}: orig=${oT[t] ?? '-'} new=${nT[t]}`));
  // reporting_periods detail from ORIGINAL
  if (oT.reporting_periods != null) console.log('orig reporting_periods:', JSON.stringify(all(o, 'SELECT * FROM reporting_periods')));
  // settings referencing deleted ids / state keys
  console.log('=== settings id/state keys in new ===');
  console.log(JSON.stringify(all(n, "SELECT key,value FROM settings WHERE key LIKE '%_id' OR key LIKE '%shift%' OR key LIKE '%period%' OR key LIKE '%bill%' OR key LIKE '%seq%' OR key LIKE '%eod%' OR key LIKE '%register%'")));
  // customers balance cols (ledger wiped)
  const custCols = all(n, 'PRAGMA table_info(customers)').map(c => c.name);
  console.log('=== customers cols ===', JSON.stringify(custCols));
  if (custCols.some(c => /balanc|outstand|due|credit|khata/i.test(c))) {
    const bc = custCols.filter(c => /balanc|outstand|due|credit|khata/i.test(c));
    console.log('nonzero balances:', JSON.stringify(all(n, `SELECT id,name,${bc.join(',')} FROM customers WHERE ${bc.map(c => `${c}<>0`).join(' OR ')}`)));
  }
  // tables: leftover refs to wiped orders/bills
  const tCols = all(n, 'PRAGMA table_info(tables)').map(c => c.name);
  console.log('=== tables cols ===', JSON.stringify(tCols));
  const refCols = tCols.filter(c => /order|bill|session|open/i.test(c));
  if (refCols.length) console.log('nonnull table refs:', JSON.stringify(all(n, `SELECT id,name,${refCols.join(',')} FROM tables WHERE ${refCols.map(c => `${c} IS NOT NULL`).join(' OR ')}`)));
  // any table with non-null refs to wiped ids (loose scan of *_id columns on remaining nonempty tables)
  console.log('=== loose *_id ref scan (non-wiped tables with rows) ===');
  const keepT = Object.keys(nT).filter(t => nT[t] > 0);
  for (const t of keepT) {
    const cols = all(n, `PRAGMA table_info(${t})`).map(c => c.name).filter(c => /^(bill|order|shift|purchase|payment|kot|bot)_id$/.test(c));
    for (const c of cols) {
      const r = all(n, `SELECT COUNT(*) n FROM ${t} WHERE ${c} IS NOT NULL`);
      if (r[0].n > 0) console.log(`  ${t}.${c}: ${r[0].n} non-null`);
    }
  }
  // key tables intact
  console.log('=== masters intact ===');
  ['menu_items', 'menu_item_prices', 'categories', 'tax_profiles', 'suppliers', 'users', 'tables', 'customers', 'settings', 'excise_archive_items', 'excise_archive_movements', 'daily_register_items', 'scm_code_map'].forEach(t => { if (t in nT) console.log(`  ${t}: orig=${oT[t] ?? '-'} new=${nT[t]}`); });
  o.close(); n.close();
}).catch(e => console.log('ERR', e.message));
