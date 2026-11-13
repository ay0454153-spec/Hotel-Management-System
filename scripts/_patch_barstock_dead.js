// Patch worktree: BarStock default-hides dead rows (unlinked + empty)
// + inventory:getAll exposes menu_link_count (peg OR sealed link).
const fs = require('fs')
const W = 'C:\\Projects\\Hotel bar dost\\hotelbardost-app-deepali-app'
const crlf = t => t.replace(/\n/g, '\r\n')
const patch = (file, swaps) => {
  let s = fs.readFileSync(file, 'utf8')
  for (const [label, old0, new0] of swaps) {
    const o = crlf(old0), n = crlf(new0)
    const c = s.split(o).length - 1
    if (c !== 1) { console.log(`FAIL ${file} :: ${label} — ${c} matches`); process.exit(1) }
    s = s.replace(o, n)
    console.log(`ok ${label}`)
  }
  fs.writeFileSync(file, s)
}

patch(W + '\\electron\\ipc\\inventory.js', [
  ['menu_link_count',
`COALESCE(c.item_type,'kitchen') <> 'bar') as dish_link
      FROM inventory_items ii`,
`COALESCE(c.item_type,'kitchen') <> 'bar') as dish_link,
      (SELECT COUNT(*) FROM menu_items m WHERE m.inventory_item_id = ii.id) as menu_link_count
      FROM inventory_items ii`],
])

patch(W + '\\src\\screens\\BarStock.jsx', [
  ['showDead state',
`  const [filter, setFilter] = useState('all')`,
`  const [filter, setFilter] = useState('all')
  const [showDead, setShowDead] = useState(false) // dead = no menu link + empty stock`],

  ['dead predicate',
`  const filteredItems = displayItems.filter(i => {`,
`  // Dead rows — nothing on the menu drains them and no stock left.
  // Kept in DB (movement/purchase history), hidden by default here.
  const isDeadItem = i => !i.is_parent_brand && !(Number(i.menu_link_count) > 0) && (Number(i.current_stock) || 0) <= 0
  const deadCount = displayItems.filter(isDeadItem).length

  const filteredItems = displayItems.filter(i => {
    if (!showDead && isDeadItem(i)) return false`],

  ['of-N counter shows hidden dead',
`{(search || filter !== 'all') && (`,
`{(search || filter !== 'all' || (!showDead && deadCount > 0)) && (`],

  ['Dead chip',
`>Below Par{belowParCount > 0 ? \` · \${belowParCount}\` : ''}</button>`,
`>Below Par{belowParCount > 0 ? \` · \${belowParCount}\` : ''}</button>
            <button
              onClick={() => setShowDead(v => !v)}
              title="Inventory rows no menu item drains and with zero stock — kept for history, hidden by default"
              className={\`px-3.5 py-1.5 text-xs font-bold rounded-full border transition-all \${showDead ? 'bg-gray-700 text-white border-gray-700 shadow-sm' : 'bg-white text-gray-500 border-dashed border-gray-300 hover:border-gray-400'}\`}
            >Dead{deadCount > 0 ? \` · \${deadCount}\` : ''}</button>`],
])
console.log('done')
