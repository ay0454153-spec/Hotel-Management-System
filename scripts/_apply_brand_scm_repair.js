// scripts/_apply_brand_scm_repair.js — apply hotelbardost-brand-scm-repair.csv to the
// LIVE hotel-deepali DB. Inserts the 13 missing SKUs (explicit ids, stock via adjustment
// movement), skips dup-group loser 679 (live 104 stays), leaves B/C/D pet-variant pairs
// intact. Requires Electron CLOSED (app holds its own in-memory copy).
// Run: node scripts/_apply_brand_scm_repair.js
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DBP = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db');
const CSVP = 'C:/Users/sachR/Downloads/hotelbardost-brand-scm-repair.csv';
const BACKUP = DBP.replace(/samindra\.db$/, `samindra-pre-scm-repair-${new Date().toISOString().slice(0,16).replace(/[:T]/g,'-')}.db`);

// scm_code_map-derived codes for CSV NO-SCM rows (audit-confident matches only)
const SCM_FIX = { 667: 'SCMPL0040939', 669: 'SCMPL0043810' };
const SKIP = new Set([679]); // dup-group A loser — live 104 keeps SCMBR0018131

const allRows = (db, sql, p = []) => { const s = db.prepare(sql); s.bind(p); const o = []; while (s.step()) o.push(s.getAsObject()); s.free(); return o; };
const oneRow = (db, sql, p = []) => allRows(db, sql, p)[0] || null;
const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };

const parseCsv = t => t.split(/\r?\n/).filter(Boolean).slice(1).map(l => {
  const [item_id, brand_name, size_ml, scm_code, mrp, cost, stock, created_at, excise_class, pos_category, dup_group, action] = l.split(',');
  return { item_id: Number(item_id), brand_name, size_ml, scm_code: (scm_code||'').trim(), mrp, cost, stock, created_at, excise_class: excise_class||null, pos_category: pos_category||'IMFL', dup_group, action: action || '' };
});

(async () => {
  const SQL = await initSqlJs();
  const rows = parseCsv(fs.readFileSync(CSVP, 'utf8'));
  const db = new SQL.Database(fs.readFileSync(DBP));

  const report = { inserted: [], skipped: [], nameCollisions: [], scmAssigned: [], errors: [] };
  db.run('BEGIN');
  try {
    for (const r of rows) {
      if (oneRow(db, 'SELECT id FROM inventory_items WHERE id=?', [r.item_id])) continue; // exists
      if (SKIP.has(r.item_id)) { report.skipped.push(`${r.item_id} ${r.brand_name} (dup — live 104 kept)`); continue; }
      // name+size collision guard
      const near = allRows(db, 'SELECT id,name FROM inventory_items WHERE bottle_size_ml=? AND is_liquor=1', [num(r.size_ml)])
        .filter(i => norm(i.name) === norm(r.brand_name));
      if (near.length) { report.nameCollisions.push(`${r.item_id} "${r.brand_name}" matches live ${near[0].id}`); continue; }

      const scm = r.scm_code || SCM_FIX[r.item_id] || null;
      if (scm && !r.scm_code) report.scmAssigned.push(`${r.item_id} ${r.brand_name} → ${scm}`);
      const stock = Math.max(0, num(r.stock) || 0);
      db.run(
        `INSERT INTO inventory_items (id,name,category,unit,is_liquor,bottle_size_ml,mrp,cost_per_unit,scm_item_code,excise_class,
           current_stock,store_stock,counter_stock,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,datetime('now','localtime'))`,
        [r.item_id, r.brand_name, r.pos_category, 'bottles', 1, num(r.size_ml), num(r.mrp), num(r.cost),
         scm, r.excise_class, stock, stock]
      );
      if (stock > 0) {
        db.run(
          `INSERT INTO stock_movements (inventory_item_id,movement_type,quantity,reference_type,reason,notes,created_at)
           VALUES (?,?,?,?,?,?,datetime('now','localtime'))`,
          [r.item_id, 'adjustment', stock, 'scm_repair_import', 'scm_repair_opening',
           `SKU created from brand-scm-repair.csv (source client DB snapshot)`]
        );
      }
      report.inserted.push(`${r.item_id} ${r.brand_name} ${r.size_ml}ml scm=${scm||'-'} stock=${stock}${num(r.stock)<0?` (csv ${r.stock} clamped)`:''}`);
    }
    db.run('COMMIT');
  } catch (e) {
    db.run('ROLLBACK');
    report.errors.push(e.message);
  }

  // verify
  const after = oneRow(db, `SELECT COUNT(*) n, SUM(CASE WHEN scm_item_code IS NOT NULL AND scm_item_code!='' THEN 1 ELSE 0 END) coded
    FROM inventory_items WHERE is_liquor=1 AND COALESCE(is_parent_brand,0)=0`);
  const dupScm = allRows(db, `SELECT scm_item_code,COUNT(*) n FROM inventory_items WHERE scm_item_code IS NOT NULL AND scm_item_code!='' GROUP BY 1 HAVING n>1`);
  console.log('== APPLY REPORT ==');
  report.inserted.forEach(x => console.log('  +', x));
  report.skipped.forEach(x => console.log('  ~', x));
  report.nameCollisions.forEach(x => console.log('  !', x));
  report.scmAssigned.forEach(x => console.log('  @', x));
  report.errors.forEach(x => console.log('  ERROR', x));
  console.log(`liquor SKUs: ${after.n}, scm-coded: ${after.coded}, missing: ${after.n - after.coded}`);
  console.log(`scm collisions: ${dupScm.length}`);

  if (!report.errors.length) {
    fs.copyFileSync(DBP, BACKUP);
    console.log(`pre-write backup: ${BACKUP}`);
    fs.writeFileSync(DBP, Buffer.from(db.export()));
    console.log(`WROTE ${DBP}`);
  } else {
    console.log('NOT WRITTEN — errors above');
  }
  db.close();
})();
