// READ-ONLY: Deepali category detail — Liquor catch-all items, Brandy SKU, orphan links
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }

  console.log('== MENU ITEMS under Liquor cat (id 3) ==')
  all(`SELECT m.name, m.peg_size_ml peg, i.category invcat, i.name inv
       FROM menu_items m LEFT JOIN inventory_items i ON i.id=m.inventory_item_id
       WHERE m.category_id=3 ORDER BY i.category, m.name`)
    .forEach(r => console.log((r.invcat || '-').padEnd(13), String(r.peg || 'sealed').padEnd(6), r.name, '=>', r.inv || 'NO LINK'))

  console.log('\n== BRANDY SKU ==')
  console.log(JSON.stringify(all(`SELECT id,name,current_stock,store_stock,counter_stock FROM inventory_items WHERE category='Brandy'`)))

  console.log('\n== MENU CATS of items linked to orphan-cat liquor SKUs ==')
  all(`SELECT i.category invcat, c.name menucat, COUNT(*) n, GROUP_CONCAT(m.name,'; ') eg
       FROM menu_items m JOIN inventory_items i ON i.id=m.inventory_item_id
       LEFT JOIN categories c ON c.id=m.category_id
       WHERE i.category IN ('Wines','Strong Beer','Mild Beer','Brandy')
       GROUP BY invcat, menucat`)
    .forEach(r => console.log((r.invcat || '-').padEnd(13), '-> menucat:', (r.menucat || '?').padEnd(10), '(' + r.n + ')  eg:', (r.eg || '').slice(0, 80)))

  console.log('\n== UNLINKED liquor SKUs (no menu row references them) ==')
  all(`SELECT i.category, COUNT(*) n FROM inventory_items i
       WHERE i.is_liquor=1 AND NOT EXISTS(SELECT 1 FROM menu_items m WHERE m.inventory_item_id=i.id)
       GROUP BY i.category`)
    .forEach(r => console.log((r.category || '-').padEnd(13), r.n))

  console.log('\n== KITCHEN ORPHAN-CAT SKUs — dish shadow or raw material? ==')
  all(`SELECT i.category, i.name, i.current_stock,
            CASE WHEN EXISTS(SELECT 1 FROM menu_items m WHERE m.inventory_item_id=i.id) THEN 'menu-linked' ELSE 'stock-only' END kind
       FROM inventory_items i
       WHERE i.is_liquor=0 AND (i.category NOT IN (SELECT name FROM categories) OR i.category IS NULL)
       ORDER BY kind, i.category, i.name`)
    .forEach(r => console.log(r.kind.padEnd(11), (r.category || '(null)').padEnd(14), String(r.current_stock).padEnd(8), r.name))

  console.log('\n== liquor SKU name list under orphan cats (stock>0 only) ==')
  all(`SELECT i.category, i.name, i.current_stock FROM inventory_items i
       WHERE i.is_liquor=1 AND i.category IN ('Wines','Strong Beer','Mild Beer','Brandy')
         AND (i.current_stock>0 OR i.store_stock>0 OR i.counter_stock>0)
       ORDER BY i.category, i.name`)
    .forEach(r => console.log((r.category || '-').padEnd(13), String(r.current_stock).padStart(6), r.name))

  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
