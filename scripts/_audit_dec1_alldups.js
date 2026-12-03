// Full duplicate-brand audit: every item created Nov 19-20 (TP window) vs pre-existing items.
const fs = require('fs');
const initSqlJs = require('sql.js');
const path = require('path');
const DBP = 'C:/Users/sachR/Downloads/hotelbardost-backup-1796041897365.db';

const STOP = new Set(['the','a','an','of','and','super','premium','deluxe','xxx','xx','vatted','blended','pure','grain','fine','rare','very','old','pet','can','bottle','bottles','glass','flavoured','flavor']);
const strip = s => String(s||'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
const stem = s => strip(s).split(' ').filter(t => t && !STOP.has(t) && !/^\d+$/.test(t) && !/^(ml|ltr|l|cl)$/.test(t)).join(' ');
const sizeMl = s => { const m = String(s||'').match(/(\d{2,4})\s*ml/i); return m ? +m[1] : null; };

(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(DBP));
  const all = (q, p = []) => { const s = db.prepare(q); s.bind(p); const r = []; while (s.step()) r.push(s.getAsObject()); s.free(); return r; };

  const items = all(`SELECT id,name,display_name,category,bottle_size_ml,unit,scm_item_code,mrp,cost_per_unit,excise_class,origin,current_stock,store_stock,counter_stock,created_at,is_liquor FROM inventory_items ORDER BY id`);
  const recent = items.filter(i => i.created_at >= '2026-11-19');
  const older = items.filter(i => i.created_at < '2026-11-19');

  const out = { recent_count: recent.length, recent: [] };
  for (const n of recent) {
    const nStem = stem(n.name);
    const nSize = n.bottle_size_ml || sizeMl(n.name);
    const cands = older.filter(o => {
      const oStem = stem(o.name);
      if (!oStem || !nStem) return false;
      // same stem either direction (one contains the other) OR identical
      const stemHit = oStem === nStem || oStem.includes(nStem) || nStem.includes(oStem);
      // token overlap >= 80% of the smaller set
      const nt = new Set(nStem.split(' ')), ot = new Set(oStem.split(' '));
      const inter = [...nt].filter(t => ot.has(t)).length;
      const overlap = inter / Math.max(1, Math.min(nt.size, ot.size));
      return stemHit || overlap >= 0.8;
    }).map(o => ({ id: o.id, name: o.name, size: o.bottle_size_ml, scm: o.scm_item_code, created: o.created_at,
                  sameSize: (o.bottle_size_ml === nSize) || (o.bottle_size_ml === n.bottle_size_ml),
                  stock: o.current_stock }));
    // purchase link?
    const pl = all(`SELECT pi.purchase_id,pi.item_name,p.tp_number FROM purchase_items pi JOIN purchases p ON p.id=pi.purchase_id WHERE pi.inventory_item_id=?`, [n.id]);
    const menu = all(`SELECT id,name,price,is_available FROM menu_items WHERE inventory_item_id=?`, [n.id]);
    const movs = all(`SELECT COUNT(*) n FROM stock_movements WHERE inventory_item_id=?`, [n.id]);
    out.recent.push({ id: n.id, name: n.name, size_ml: n.bottle_size_ml, scm: n.scm_item_code,
      created: n.created_at, stock: n.current_stock, cost: n.cost_per_unit, mrp: n.mrp,
      display: n.display_name, unit: n.unit,
      via_purchase: pl, menu_rows: menu, movement_count: movs[0].n,
      possible_dupes_of: cands });
  }

  // Global stem-dup scan across ALL liquor items (any age)
  const byStem = {};
  for (const i of items.filter(x => x.is_liquor)) {
    const k = stem(i.name) + '|' + (i.bottle_size_ml || sizeMl(i.name) || '?');
    (byStem[k] = byStem[k] || []).push(i);
  }
  out.global_stem_dups = Object.entries(byStem).filter(([, v]) => v.length > 1)
    .map(([k, v]) => ({ key: k, items: v.map(i => ({ id: i.id, name: i.name, size: i.bottle_size_ml, scm: i.scm_item_code, stock: i.current_stock, created: i.created_at })) }));

  const p = path.join(__dirname, '_audit_dec1_alldups_out.json');
  fs.writeFileSync(p, JSON.stringify(out, null, 2));
  console.log('written', p);
  console.log('recent items:', recent.length);
  for (const r of out.recent) {
    console.log(`\n#${r.id} ${r.name} (${r.size_ml}ml) scm=${r.scm} created=${r.created} stock=${r.stock} purchase=${r.via_purchase.length? r.via_purchase[0].tp_number : 'NONE-manual'} menuRows=${r.menu_rows.length}`);
    r.possible_dupes_of.forEach(c => console.log(`   dup? #${c.id} ${c.name} (${c.size}ml) scm=${c.scm} sameSize=${c.sameSize} stock=${c.stock}`));
  }
  console.log('\n=== GLOBAL stem+size dup keys ===', out.global_stem_dups.length);
  out.global_stem_dups.forEach(d => console.log(d.key, '=>', d.items.map(i => i.id).join(',')));
})();
