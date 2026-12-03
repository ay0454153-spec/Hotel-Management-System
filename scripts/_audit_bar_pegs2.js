// Read-only audit #2: bar menu data integrity — priority-ordered findings.
//   P1 orphan links (menu.inventory_item_id -> dead SKU)
//   P2 cross-brand peg links (row name's brand != linked SKU family brand)
//   P2 peg_size_ml > bottle_size_ml (can't pour 60 off a 30-pack)
//   P3 unlinked bar-category rows (no inventory_item_id at all)
//   P3 name-ml != peg_size_ml ('X 60ml' row carrying peg_size 30)
//   P3 same-name rows in one category (normalized-name dupes)
//   P3 orphan liquor SKUs (stock exists, zero menu rows — can't sell it)
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = process.argv[2]

const norm = (s) => String(s || '').toLowerCase()
  .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
const stripMl = (s) => norm(s)
  .replace(/\b\d+\s*ml\b/g, '').replace(/\s+/g, ' ').trim()

const run = async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(path))
  const q = (sql, params = []) => {
    const s = db.prepare(sql); s.bind(params)
    const out = []
    while (s.step()) out.push(s.getAsObject())
    s.free(); return out
  }

  const inv = q(`SELECT id, name, display_name, bottle_size_ml, parent_item_id, is_parent_brand, is_liquor, category
                 FROM inventory_items`)
  const invMap = new Map(inv.map(i => [i.id, i]))
  const rootOf = (id) => { let r = invMap.get(id); const seen = new Set(); while (r && r.parent_item_id && invMap.has(r.parent_item_id) && !seen.has(r.id)) { seen.add(r.id); r = invMap.get(r.parent_item_id) } return r || invMap.get(id) }

  const cats = q(`SELECT id, name FROM categories`)
  const barCats = new Set(cats.filter(c => /imfl|mml|wine|laquor|liquor|beer|fermat|brandy|rum|vodka|whisky|gin|scotch|breezer/i.test(c.name || '')).map(c => c.id))

  const menu = q(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.is_available, m.category_id,
                         m.inventory_item_id, m.short_code, m.barcode, c.name AS cat
                  FROM menu_items m LEFT JOIN categories c ON c.id = m.category_id`)

  const issues = { p1: [], p2: [], p3: [] }
  const nameKey = new Map() // norm-name|cat -> first row (same-name dupe hunt)

  for (const m of menu) {
    const sku = invMap.get(m.inventory_item_id)
    const root = m.inventory_item_id ? rootOf(m.inventory_item_id) : null

    // P1 — orphan link
    if (m.inventory_item_id && !sku)
      issues.p1.push(`ORPHAN LINK: "${m.name}" (#${m.id}) -> inventory_item_id ${m.inventory_item_id} doesn't exist`)

    // P2 — cross-brand: menu name brand vs SKU family brand
    if (sku && root) {
      const menuBrand = stripMl(m.name)
      const skuBrand = stripMl(root.display_name || root.name)
      const mTok = new Set(menuBrand.split(' ').filter(t => t.length > 1))
      const sTok = new Set(skuBrand.split(' ').filter(t => t.length > 1))
      const shared = [...mTok].filter(t => sTok.has(t))
      if (shared.length === 0 && mTok.size > 0 && sTok.size > 0)
        issues.p2.push(`CROSS-LINK: "${m.name}" (${m.peg_size_ml ?? 'sealed'}) -> SKU "${root.display_name || root.name}" ${root.bottle_size_ml}ml — no brand words shared`)
    }

    // P2 — peg bigger than the bottle it pours from
    if (sku && m.peg_size_ml != null && sku.bottle_size_ml && m.peg_size_ml > sku.bottle_size_ml)
      issues.p2.push(`PEG > BOTTLE: "${m.name}" peg ${m.peg_size_ml}ml > SKU "${sku.name}" bottle ${sku.bottle_size_ml}ml`)

    // P3 — bar row with no SKU link at all
    if (!m.inventory_item_id && barCats.has(m.category_id))
      issues.p3.push(`UNLINKED: "${m.name}" — bar category "${m.cat}" but no stock link`)

    // P3 — name ml doesn't match the peg ml on the row
    if (m.peg_size_ml != null) {
      const nm = String(m.name).match(/(\d+)\s*ml/i)
      if (nm && Number(nm[1]) !== m.peg_size_ml)
        issues.p3.push(`NAME≠PEG: "${m.name}" says ${nm[1]}ml but peg_size_ml = ${m.peg_size_ml}`)
    }

    // P3 — same normalized name in same category
    const nk = `${norm(m.name)}|${m.category_id ?? '-'}`
    if (nameKey.has(nk))
      issues.p3.push(`NAME DUP: "${m.name}" (#${m.id}) same as #${nameKey.get(nk)} in ${m.cat || 'uncategorised'}`)
    else nameKey.set(nk, m.id)
  }

  // Orphan liquor SKUs (stock exists but NO menu rows at all) — can't sell it
  const linked = new Set(menu.map(m => m.inventory_item_id).filter(Boolean))
  for (const i of inv) {
    if (!i.is_liquor) continue
    const root = rootOf(i.id)
    if (i.id === root?.id && !linked.has(i.id) && !inv.some(c => c.parent_item_id === i.id && linked.has(c.id)))
      issues.p3.push(`NO MENU: SKU "${i.display_name || i.name}" ${i.bottle_size_ml}ml — stock exists, zero menu rows`)
  }

  for (const [k, label] of [['p1', 'P1 — BROKEN'], ['p2', 'P2 — WRONG LINK'], ['p3', 'P3 — GAPS / HYGIENE']]) {
    console.log(`\n=== ${label} (${issues[k].length}) ===`)
    issues[k].forEach(x => console.log(' ' + x))
  }
}

run().catch(e => { console.error(e); process.exit(1) })
