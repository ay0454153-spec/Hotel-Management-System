// READ-ONLY: Hotel Deepali per-brand audit — excise class, sizes, case size,
// SCM codes, menu links, stock position, pool movements.
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const show = (title, rows, max = 200) => {
    console.log(`\n== ${title} ==`)
    if (!rows.length) return console.log('(none)')
    const cols = Object.keys(rows[0])
    const w = cols.map(c => Math.max(c.length, ...rows.map(r => String(r[c] == null ? '' : r[c]).length)))
    console.log(cols.map((c, i) => c.padEnd(w[i])).join('  '))
    console.log(w.map(x => '-'.repeat(x)).join('  '))
    rows.slice(0, max).forEach(r => console.log(cols.map((c, i) => String(r[c] == null ? '' : r[c]).padEnd(w[i])).join('  ')))
    if (rows.length > max) console.log(`… +${rows.length - max} more`)
  }

  show('EXCISE CLASS × ORIGIN × CATEGORY (liquor SKUs)', all(
    `SELECT i.category, COALESCE(i.excise_class,'(null)') excise_class, COALESCE(i.origin,'(null)') origin,
            COUNT(*) skus
     FROM inventory_items i WHERE i.is_liquor=1
     GROUP BY i.category, i.excise_class, i.origin ORDER BY i.category, skus DESC`))

  show('BOTTLE SIZE distribution per category', all(
    `SELECT i.category, COALESCE(i.bottle_size_ml,-1) size_ml, COUNT(*) skus
     FROM inventory_items i WHERE i.is_liquor=1
     GROUP BY i.category, i.bottle_size_ml ORDER BY i.category, size_ml DESC`))

  show('CASE SIZE coverage (liquor)', all(
    `SELECT i.category,
            SUM(CASE WHEN i.case_size>0 THEN 1 ELSE 0 END) with_case,
            SUM(CASE WHEN NOT(i.case_size>0) THEN 1 ELSE 0 END) no_case,
            SUM(CASE WHEN i.conversion_qty>0 THEN 1 ELSE 0 END) with_convqty
     FROM inventory_items i WHERE i.is_liquor=1 GROUP BY i.category`))

  show('SCM / supplier pins / parent shells (liquor)', all(
    `SELECT i.category, COUNT(*) skus,
            SUM(CASE WHEN i.scm_item_code IS NOT NULL AND i.scm_item_code<>'' THEN 1 ELSE 0 END) scm_coded,
            SUM(CASE WHEN i.preferred_supplier_id IS NOT NULL THEN 1 ELSE 0 END) supplier_pinned,
            SUM(CASE WHEN i.is_parent_brand=1 THEN 1 ELSE 0 END) parent_shells
     FROM inventory_items i WHERE i.is_liquor=1 GROUP BY i.category`))

  // Brand stems: strip trailing size/shorthand so 750/375/180 roll into one brand
  const items = all(`SELECT i.id, i.name, i.display_name, i.category, i.bottle_size_ml, i.case_size,
       i.current_stock, i.store_stock, i.counter_stock, i.is_parent_brand,
       i.scm_item_code,
       (SELECT COUNT(*) FROM menu_items m WHERE m.inventory_item_id=i.id AND m.peg_size_ml IS NULL) sealed_rows,
       (SELECT COUNT(*) FROM menu_items m WHERE m.inventory_item_id=i.id AND m.peg_size_ml IS NOT NULL) peg_rows
     FROM inventory_items i WHERE i.is_liquor=1 ORDER BY i.category, i.name`)
  const stem = n => String(n || '').trim().toLowerCase()
    .replace(/[()[\]]/g, ' ')
    .replace(/\d{2,4}\s*ml\b/g, ' ')
    .replace(/\b(f|q|p|n|nip|nips|half|quarter|full|ml|pet)\b/g, ' ')
    .replace(/\s{2,}/g, ' ').trim()
  const byBrand = new Map()
  for (const it of items) {
    const k = stem(it.display_name || it.name) || 'items'
    if (!byBrand.has(k)) byBrand.set(k, { brand: k, category: it.category, skus: 0, sizes: [], sealed: 0, pegs: 0, no_case: 0, scm: 0, stock: 0 })
    const b = byBrand.get(k)
    b.skus++
    b.sizes.push(it.bottle_size_ml || '?')
    b.sealed += it.sealed_rows; b.pegs += it.peg_rows
    if (!(it.case_size > 0)) b.no_case++
    if (it.scm_item_code) b.scm++
    b.stock += Number(it.current_stock) || 0
  }
  const brands = [...byBrand.values()]
    .map(b => ({ brand: b.brand, category: b.category, skus: b.skus, sizes: b.sizes.join('/'), sealed_rows: b.sealed, peg_rows: b.pegs, no_case_size: b.no_case, scm: b.scm, cur_stock: +b.stock.toFixed(2) }))
    .sort((a, b) => a.category.localeCompare(b.category) || a.brand.localeCompare(b.brand))
  show(`BRANDS (${brands.length}) — per-brand rollup`, brands, 120)

  show('OPENING-STOCK-RELEVANT GAPS', [
    ...all(`SELECT 'no bottle_size_ml' gap, COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND (bottle_size_ml IS NULL OR bottle_size_ml<=0)`),
    ...all(`SELECT 'no category' gap, COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND (category IS NULL OR category='')`),
    ...all(`SELECT 'category not in categories table' gap, COUNT(*) n FROM inventory_items i WHERE i.is_liquor=1 AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.name=i.category)`),
    ...all(`SELECT 'SKU with no menu rows' gap, COUNT(*) n FROM inventory_items i WHERE i.is_liquor=1 AND NOT EXISTS (SELECT 1 FROM menu_items m WHERE m.inventory_item_id=i.id)`),
    ...all(`SELECT 'no excise_class' gap, COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND (excise_class IS NULL OR excise_class='')`),
    ...all(`SELECT 'parent brand shells' gap, COUNT(*) n FROM inventory_items WHERE is_liquor=1 AND is_parent_brand=1`),
  ])

  show('MOVEMENT REASONS present (pool markers / opening)', all(
    `SELECT reason, COUNT(*) n, MIN(created_at) first_at, MAX(created_at) last_at
     FROM stock_movements WHERE reason IS NOT NULL GROUP BY reason ORDER BY n DESC`))

  show('STOCK TOTALS (this dev copy — client PC may differ)', all(
    `SELECT i.category, COUNT(*) skus,
            ROUND(SUM(i.store_stock),2) store, ROUND(SUM(i.counter_stock),2) counter, ROUND(SUM(i.current_stock),2) total
     FROM inventory_items i WHERE i.is_liquor=1 GROUP BY i.category`))

  db.close()
}).catch(e => { console.log('ERR', e.message); process.exit(1) })
