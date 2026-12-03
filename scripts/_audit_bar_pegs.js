// Read-only audit: bar menu peg rows per liquor family.
// Groups menu_items by their linked inventory SKU family (parent brand
// folds its sub-brands), lists sealed + peg rows, flags duplicate peg
// sizes and pegs missing vs the family's own ladder union.
const initSqlJs = require('sql.js')
const fs = require('fs')
const path = process.argv[2]

const run = async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(path))
  const q = (sql, params = []) => {
    const s = db.prepare(sql); s.bind(params)
    const out = []
    while (s.step()) out.push(s.getAsObject())
    s.free(); return out
  }

  const inv = q(`SELECT id, name, display_name, bottle_size_ml, parent_item_id, is_parent_brand, is_liquor
                 FROM inventory_items WHERE COALESCE(is_liquor,0)=1`)
  const rootOf = (id, map) => { let r = map.get(id); while (r && r.parent_item_id && map.has(r.parent_item_id)) r = map.get(r.parent_item_id); return r || map.get(id) }
  const invMap = new Map(inv.map(i => [i.id, i]))

  const menu = q(`SELECT m.id, m.name, m.price, m.peg_size_ml, m.is_available, m.category_id,
                         m.inventory_item_id, c.name AS cat
                  FROM menu_items m LEFT JOIN categories c ON c.id = m.category_id
                  WHERE m.inventory_item_id IN (SELECT id FROM inventory_items WHERE COALESCE(is_liquor,0)=1)
                  ORDER BY m.name`)

  // Family = parent-root SKU + its children SKUs.
  const fams = new Map()
  for (const m of menu) {
    const root = rootOf(m.inventory_item_id, invMap) || { id: m.inventory_item_id, name: '?' }
    const k = root.id
    if (!fams.has(k)) fams.set(k, { label: root.display_name || root.name, btl: root.bottle_size_ml, rows: [] })
    fams.get(k).rows.push(m)
  }

  let dupCount = 0, missCount = 0
  const lines = []
  for (const [k, f] of [...fams.entries()].sort((a, b) => a[1].label.localeCompare(b[1].label))) {
    const sealed = f.rows.filter(r => r.peg_size_ml == null)
    const pegs = f.rows.filter(r => r.peg_size_ml != null).sort((a, b) => a.peg_size_ml - b.peg_size_ml)
    const pegSizes = [...new Set(pegs.map(p => p.peg_size_ml))]
    // Duplicate peg size = same ml twice in the family.
    const seen = new Map()
    const dups = []
    for (const p of pegs) { if (seen.has(p.peg_size_ml)) dups.push(`${p.peg_size_ml}ml ×${seen.get(p.peg_size_ml) + 1} ("${p.name}")`); else seen.set(p.peg_size_ml, 1); }
    if (dups.length) dupCount += dups.length
    // Missing of the standard ladder the family itself should serve.
    const missing = [30, 60, 90].filter(s => !pegSizes.includes(s))
    if (missing.length && pegs.length) missCount += missing.length

    lines.push(`\n${f.label} · ${f.btl}ml btl — ${sealed.length} sealed, ${pegs.length} peg rows [${pegSizes.join('/') || '—'}]`)
    for (const r of sealed) lines.push(`   sealed  ${r.name} — ₹${r.price} ${r.is_available ? '' : '(hidden)'}${r.cat ? ` · ${r.cat}` : ' · NO CAT'}`)
    for (const r of pegs) lines.push(`   ${String(r.peg_size_ml).padStart(4)}ml  ${r.name} — ₹${r.price} ${r.is_available ? '' : '(hidden)'}${r.cat ? ` · ${r.cat}` : ' · NO CAT'}`)
    if (dups.length) lines.push(`   ⚠ DUP: ${dups.join(', ')}`)
    if (missing.length && pegs.length) lines.push(`   ⚠ MISSING pegs: ${missing.join(', ')}ml`)
  }

  console.log(lines.join('\n'))
  console.log(`\n=== ${fams.size} liquor families, ${menu.length} menu rows — ${dupCount} dup peg sizes, ${missCount} missing of 30/60/90 ===`)
}

run().catch(e => { console.error(e); process.exit(1) })
