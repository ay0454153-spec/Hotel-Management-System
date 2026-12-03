// Audit backup DB: (1) dup SCM-code items after TP purchase, (2) shift settle not carrying forward.
const fs = require('fs');
const initSqlJs = require('sql.js');
const path = require('path');

const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };
  const one = (q, p = []) => all(q, p)[0] || null;
  const cols = (t) => all(`PRAGMA table_info(${t})`).map(c => c.name);

  const out = {};
  out.identity = {
    schema_version: one(`SELECT MAX(version) v FROM schema_version`),
    restaurant: all(`SELECT key,value FROM settings WHERE key IN ('restaurant_name','excise_district','setup_complete')`),
  };
  out.tables = all(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`).map(r => r.name);

  // --- ISSUE 1: duplicate SCM codes ---
  out.dup_scm = all(`
    SELECT scm_item_code, COUNT(*) n, GROUP_CONCAT(id) ids, GROUP_CONCAT(name,' | ') names
    FROM inventory_items WHERE scm_item_code IS NOT NULL AND scm_item_code != ''
    GROUP BY scm_item_code HAVING COUNT(*) > 1`);

  // exact-duplicate names too
  out.dup_names = all(`
    SELECT name, COUNT(*) n, GROUP_CONCAT(id) ids
    FROM inventory_items GROUP BY LOWER(TRIM(name)) HAVING COUNT(*) > 1`);

  out.purchases_cols = cols('purchases');
  out.purchase_items_cols = cols('purchase_items');
  out.inventory_items_cols = cols('inventory_items');
  // --- recent purchases ---
  out.purchases_recent = all(`SELECT * FROM purchases ORDER BY id DESC LIMIT 15`);

  const lastPids = out.purchases_recent.slice(0, 8).map(p => p.id);
  const hasCol = (t, c) => out[t + '_cols'] && out[t + '_cols'].includes(c);
  if (lastPids.length) {
    const piCols = `pi.id, pi.purchase_id, pi.inventory_item_id`;
    const extra = ['quantity','rate','ordered_qty','batch','expiry'].filter(c => hasCol('purchase_items', c)).map(c => 'pi.' + c).join(', ');
    out.purchase_items_recent = all(`
      SELECT ${piCols}${extra ? ',' + extra : ''}, ii.name, ii.scm_item_code
      FROM purchase_items pi LEFT JOIN inventory_items ii ON ii.id = pi.inventory_item_id
      WHERE pi.purchase_id IN (${lastPids.join(',')}) ORDER BY pi.purchase_id DESC, pi.id`);
  }

  // newest inventory items (likely the "added again" ones)
  out.items_newest = all(`SELECT * FROM inventory_items ORDER BY id DESC LIMIT 25`);

  // movements referencing purchases, recent
  out.stock_movements_cols = cols('stock_movements');
  out.movements_recent = all(`SELECT * FROM stock_movements ORDER BY id DESC LIMIT 40`);

  // audit table(s)
  const auditTables = out.tables.filter(t => /audit|log/i.test(t));
  for (const t of auditTables) {
    try {
      const c = cols(t);
      out['audit_' + t + '_cols'] = c;
      const dateCol = c.find(x => /created|time|date|at/i.test(x));
      out['audit_' + t + '_recent'] = all(`SELECT * FROM ${t} ORDER BY rowid DESC LIMIT 30`);
    } catch (e) { out['audit_' + t] = String(e); }
  }

  // --- ISSUE 2: shifts ---
  out.shifts_cols = cols('shifts');
  out.shifts_all = all(`SELECT * FROM shifts ORDER BY id DESC LIMIT 12`);

  // bills/payments around the settle time
  out.bills_cols = cols('bills');
  out.bills_recent = all(`SELECT * FROM bills ORDER BY id DESC LIMIT 20`);

  const p = path.join(__dirname, '_audit_dec1_out.json');
  fs.writeFileSync(p, JSON.stringify(out, null, 2));
  console.log('written', p);
  console.log('schema_version', JSON.stringify(out.identity.schema_version));
  console.log('dup_scm count', out.dup_scm.length);
  console.log('dup_names count', out.dup_names.length);
  console.log('shifts rows', out.shifts_all.length);
})().catch(e => { console.error(e); process.exit(1); });
