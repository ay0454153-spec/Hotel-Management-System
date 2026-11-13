// One-off patch: MenuItems on hotel-deepali-app — hide pour-peg rows
// from the list; bottle rows open the brand peg/ml sheet instead.
const fs = require('fs')
const F = 'C:\\Projects\\Hotel bar dost\\hotelbardost-app-deepali-app\\src\\screens\\MenuItems.jsx'
let s = fs.readFileSync(F, 'utf8')
const orig = s
const crlf = t => t.replace(/\n/g, '\r\n')
const swap = (oldTxt0, newTxt0, label) => {
  const oldTxt = crlf(oldTxt0)
  const newTxt = crlf(newTxt0)
  const n = s.split(oldTxt).length - 1
  if (n !== 1) { console.log(`FAIL ${label}: found ${n} matches`); process.exit(1) }
  s = s.replace(oldTxt, newTxt)
  console.log(`ok ${label}`)
}

// 1. pegBrandKeys memo after pegBrandRows
swap(
`      : [], [items, pegBrand])`,
`      : [], [items, pegBrand])

  // Brand keys that own at least one peg row — bottle rows offer the
  // same peg/ml sheet entry the brand-header button exposes.
  const pegBrandKeys = useMemo(() => {
    const st = new Set()
    for (const i of items) if (i.peg_size_ml) st.add(pegBrandKey(i) || \`item-\${i.id}\`)
    return st
  }, [items])`,
'pegBrandKeys memo')

// 2. displayRows: hide pour-pegs (peg < linked bottle size) except audits
swap(
`    if (typeFilter !== 'bar' || search.trim()) return filtered.map(i => ({ item: i }))`,
`    // Pour-peg rows (30/60/90ml draining a BIGGER linked bottle) live
    // inside the brand peg/ml sheet — the list shows bottles + flat rows.
    // Search + Duplicates/No-price audits still surface them for cleanup.
    const auditMode = !!(search.trim() || dupesOnly || noPriceOnly)
    const isPourPeg = i => i.peg_size_ml && Number(i.peg_size_ml) < Number(i.bottle_size_ml || 0)
    const listRows = auditMode ? filtered : filtered.filter(i => !isPourPeg(i))
    if (typeFilter !== 'bar' || search.trim()) return listRows.map(i => ({ item: i }))`,
'displayRows pour-peg gate')

// 3. grouped flatMap: emit only visible items, keep headers (all-peg
//    brands still get their header + peg/ml button)
swap(
`      .flatMap(g => [
        { header: true, key: g.key, label: g.label, count: g.items.length },
        ...g.items.map(i => ({ item: i })),
      ])
  }, [filtered, typeFilter, search])`,
`      .flatMap(g => {
        const visible = auditMode ? g.items : g.items.filter(i => !isPourPeg(i))
        return [
          { header: true, key: g.key, label: g.label, count: g.items.length },
          ...visible.map(i => ({ item: i })),
        ]
      })
  }, [filtered, typeFilter, search, dupesOnly, noPriceOnly])`,
'grouped flatMap + deps')

// 4. per-row sheet-entry flag
swap(
`                    const nIdx = navIdxById.get(item.id)`,
`                    const nIdx = navIdxById.get(item.id)
                    const opensPegSheet = !!item.peg_size_ml || pegBrandKeys.has(pegBrandKey(item) || \`item-\${item.id}\`)`,
'opensPegSheet flag')

// 5. name cell — clickable whenever the brand has a peg sheet
swap(`item.peg_size_ml ? 'text-gray-900 cursor-pointer`, `opensPegSheet ? 'text-gray-900 cursor-pointer`, 'name cls')
swap(`item.peg_size_ml ? 'All peg/ml versions`, `opensPegSheet ? 'All peg/ml versions`, 'name title')
swap(`item.peg_size_ml ? () => openPegBrand`, `opensPegSheet ? () => openPegBrand`, 'name click')

// 6. SIZE cell — bottle rows of pegged brands get a "pegs" chip
swap(
`                              >{item.peg_size_ml}ml</button>
                            : '—'}`,
`                              >{item.peg_size_ml}ml</button>
                            : (opensPegSheet && isBarItem(item))
                              ? <button
                                  onClick={() => openPegBrand(pegBrandKey(item) || \`item-\${item.id}\`)}
                                  title="Peg/ml versions for this brand — prices, availability & pour source"
                                  className="px-1.5 py-0.5 rounded-md bg-violet-50 text-violet-700 hover:bg-violet-100 border border-violet-200 transition-colors font-bold"
                                >pegs</button>
                              : '—'}`,
'size cell pegs chip')

fs.writeFileSync(F, s)
console.log('WROTE', F, 'delta', s.length - orig.length, 'bytes')
