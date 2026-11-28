// Shared POS helpers/constants — extracted verbatim from TablesPOS.jsx so
// TablesScreen, PosScreen and the pos/* components all use one source.

export function fmtPrice(n, sym = '₹') { return `${sym}${Number(n || 0).toFixed(2)}` }

// Billing policy: settings.price_display_mode='mrp' charges the item's 'mrp'
// tier (sealed bottles linked to a SKU) instead of the menu price. Pegs and
// items without an mrp tier fall back to menu price — a pour has no bottle
// MRP. rateFlags already counts the mrp tier as on-list, so no override flag.
// `tiers` = { menu_item_id: { mrp: n, ... } } from menu:getAllTiers().
// Per-area/floor pricing was removed — menu price and the 'mrp' tier only.
export const chargePrice = (item, tiers, mrpMode) => {
  if (mrpMode) {
    const mrp = Number(tiers?.[item.id]?.mrp)
    if (mrp > 0) return mrp
  }
  return Number(item.price)
}

export const LIQUOR_FAMILY_ORDER = ['Whisky', 'Rum', 'Beer', 'Vodka', 'Wine', 'Brandy', 'Gin', 'Other']

// `board` = Price Board palette. ladder[i] = chip skin for the i-th peg
// column (small→big = light→dark, so intensity reads as pour size);
// bottle = solid skin for full-bottle chips; header = family band.
// Beer is gold (not emerald) — emerald is reserved for "in cart".
export const LIQUOR_FAMILY_META = {
  Whisky: {
    chip: 'bg-amber-100 text-amber-800 border-amber-200', accent: 'text-amber-700', solid: 'bg-amber-500 hover:bg-amber-600 text-white', tile: 'border-l-amber-500',
    board: {
      ladder: ['bg-amber-50 border-amber-200 text-amber-900', 'bg-amber-100 border-amber-300 text-amber-900', 'bg-amber-200 border-amber-400 text-amber-950', 'bg-amber-400 border-amber-600 text-amber-950'],
      hover: 'hover:bg-amber-700 hover:border-amber-800 hover:text-white',
      bottle: 'bg-amber-700 border-amber-800 text-white hover:bg-amber-900 hover:border-amber-900',
      header: 'bg-gradient-to-r from-amber-600 to-amber-700', rowHover: 'hover:bg-amber-50/80', badge: 'bg-amber-100 text-amber-800',
    },
  },
  Rum: {
    chip: 'bg-rose-100 text-rose-800 border-rose-200', accent: 'text-rose-700', solid: 'bg-rose-500 hover:bg-rose-600 text-white', tile: 'border-l-rose-500',
    board: {
      ladder: ['bg-rose-50 border-rose-200 text-rose-900', 'bg-rose-100 border-rose-300 text-rose-900', 'bg-rose-200 border-rose-400 text-rose-950', 'bg-rose-400 border-rose-600 text-rose-950'],
      hover: 'hover:bg-rose-700 hover:border-rose-800 hover:text-white',
      bottle: 'bg-rose-700 border-rose-800 text-white hover:bg-rose-900 hover:border-rose-900',
      header: 'bg-gradient-to-r from-rose-600 to-rose-700', rowHover: 'hover:bg-rose-50/80', badge: 'bg-rose-100 text-rose-800',
    },
  },
  Beer: {
    chip: 'bg-lime-100 text-lime-800 border-lime-300', accent: 'text-lime-700', solid: 'bg-lime-600 hover:bg-lime-700 text-white', tile: 'border-l-lime-500',
    board: {
      ladder: ['bg-lime-50 border-lime-200 text-lime-900', 'bg-lime-100 border-lime-300 text-lime-900', 'bg-lime-200 border-lime-400 text-lime-950', 'bg-lime-400 border-lime-600 text-lime-950'],
      hover: 'hover:bg-lime-700 hover:border-lime-800 hover:text-white',
      bottle: 'bg-lime-700 border-lime-800 text-white hover:bg-lime-900 hover:border-lime-900',
      header: 'bg-gradient-to-r from-lime-600 to-lime-700', rowHover: 'hover:bg-lime-50/80', badge: 'bg-lime-100 text-lime-800',
    },
  },
  Vodka: {
    chip: 'bg-sky-100 text-sky-800 border-sky-200', accent: 'text-sky-700', solid: 'bg-sky-500 hover:bg-sky-600 text-white', tile: 'border-l-sky-500',
    board: {
      ladder: ['bg-sky-50 border-sky-200 text-sky-900', 'bg-sky-100 border-sky-300 text-sky-900', 'bg-sky-200 border-sky-400 text-sky-950', 'bg-sky-400 border-sky-600 text-sky-950'],
      hover: 'hover:bg-sky-700 hover:border-sky-800 hover:text-white',
      bottle: 'bg-sky-700 border-sky-800 text-white hover:bg-sky-900 hover:border-sky-900',
      header: 'bg-gradient-to-r from-sky-600 to-sky-700', rowHover: 'hover:bg-sky-50/80', badge: 'bg-sky-100 text-sky-800',
    },
  },
  Wine: {
    chip: 'bg-purple-100 text-purple-800 border-purple-200', accent: 'text-purple-700', solid: 'bg-purple-500 hover:bg-purple-600 text-white', tile: 'border-l-purple-500',
    board: {
      ladder: ['bg-purple-50 border-purple-200 text-purple-900', 'bg-purple-100 border-purple-300 text-purple-900', 'bg-purple-200 border-purple-400 text-purple-950', 'bg-purple-400 border-purple-600 text-purple-950'],
      hover: 'hover:bg-purple-700 hover:border-purple-800 hover:text-white',
      bottle: 'bg-purple-700 border-purple-800 text-white hover:bg-purple-900 hover:border-purple-900',
      header: 'bg-gradient-to-r from-purple-600 to-purple-700', rowHover: 'hover:bg-purple-50/80', badge: 'bg-purple-100 text-purple-800',
    },
  },
  Brandy: {
    chip: 'bg-orange-100 text-orange-800 border-orange-200', accent: 'text-orange-700', solid: 'bg-orange-500 hover:bg-orange-600 text-white', tile: 'border-l-orange-500',
    board: {
      ladder: ['bg-orange-50 border-orange-200 text-orange-900', 'bg-orange-100 border-orange-300 text-orange-900', 'bg-orange-200 border-orange-400 text-orange-950', 'bg-orange-400 border-orange-600 text-orange-950'],
      hover: 'hover:bg-orange-700 hover:border-orange-800 hover:text-white',
      bottle: 'bg-orange-700 border-orange-800 text-white hover:bg-orange-900 hover:border-orange-900',
      header: 'bg-gradient-to-r from-orange-600 to-orange-700', rowHover: 'hover:bg-orange-50/80', badge: 'bg-orange-100 text-orange-800',
    },
  },
  Gin: {
    chip: 'bg-teal-100 text-teal-800 border-teal-200', accent: 'text-teal-700', solid: 'bg-teal-500 hover:bg-teal-600 text-white', tile: 'border-l-teal-500',
    board: {
      ladder: ['bg-teal-50 border-teal-200 text-teal-900', 'bg-teal-100 border-teal-300 text-teal-900', 'bg-teal-200 border-teal-400 text-teal-950', 'bg-teal-400 border-teal-600 text-teal-950'],
      hover: 'hover:bg-teal-700 hover:border-teal-800 hover:text-white',
      bottle: 'bg-teal-700 border-teal-800 text-white hover:bg-teal-900 hover:border-teal-900',
      header: 'bg-gradient-to-r from-teal-600 to-teal-700', rowHover: 'hover:bg-teal-50/80', badge: 'bg-teal-100 text-teal-800',
    },
  },
  Other: {
    chip: 'bg-gray-100 text-gray-700 border-gray-200', accent: 'text-gray-600', solid: 'bg-gray-500 hover:bg-gray-600 text-white', tile: 'border-l-gray-400',
    board: {
      ladder: ['bg-slate-50 border-slate-200 text-slate-900', 'bg-slate-100 border-slate-300 text-slate-900', 'bg-slate-200 border-slate-400 text-slate-950', 'bg-slate-400 border-slate-600 text-slate-950'],
      hover: 'hover:bg-slate-700 hover:border-slate-800 hover:text-white',
      bottle: 'bg-slate-700 border-slate-800 text-white hover:bg-slate-900 hover:border-slate-900',
      header: 'bg-gradient-to-r from-slate-600 to-slate-700', rowHover: 'hover:bg-slate-50/80', badge: 'bg-slate-100 text-slate-800',
    },
  },
}

// Units left on the counter for a variation. counter_stock is tracked in
// bottle units; peg sales consume (qty * peg_ml / bottle_ml) bottles, so
// pegs-left = counter_stock * bottle_ml / peg_ml. Full-bottle items (no
// peg_size_ml) consume whole bottles.
export const getVariationStockLeft = (item) => {
  if (item.counter_stock == null) return null
  const counter = Number(item.counter_stock)
  if (!Number.isFinite(counter)) return null
  if (item.peg_size_ml && item.bottle_size_ml) {
    return Math.floor((counter * Number(item.bottle_size_ml)) / Number(item.peg_size_ml))
  }
  return Math.floor(counter)
}

export const normalizeLiquorFamily = (value) => {
  const text = String(value || '').toLowerCase().trim()
  if (!text) return 'Other'
  if (text.includes('whisky') || text.includes('scotch') || text.includes('bourbon')) return 'Whisky'
  if (text.includes('rum')) return 'Rum'
  if (text.includes('beer')) return 'Beer'
  if (text.includes('vodka')) return 'Vodka'
  if (text.includes('wine')) return 'Wine'
  if (text.includes('brandy')) return 'Brandy'
  if (text.includes('gin')) return 'Gin'
  return 'Other'
}

// Effective family for an item. Class-named registries ('IMFL', 'MML',
// 'Fermated Laqours'...) normalize to 'Other' — retry on the bottle/item
// name where the real family word lives ('8PM Whisky' → Whisky). Genuine
// unclassifiables still land 'Other'.
export const liquorFamilyOf = (item) => {
  const fam = normalizeLiquorFamily(item?.liquor_family || item?.category_name || '')
  if (fam !== 'Other') return fam
  return normalizeLiquorFamily(item?.bottle_name || item?.name || '')
}

// Brand grouping — one tile per brand across ALL its sellable pours.
// Key prefers the source-bottle name (cleaner than menu names) and strips
// every size token: "Royal Stag (90 Ml)" and bottle "Royal Stag 180ml"
// both key to 'royal stag'. No schema change — derived at render.
const STRIP_SIZE = /\s*\(?\d+(?:\.\d+)?\s*ml\)?/gi
// Sale-mode suffixes (SEAL/PK/PARCEL) are folded into the parent brand —
// they render as labeled chips on the brand tile, not separate tiles.
const STRIP_SUFFIX = /\s*\b(sealed?|pk|pack|parcel)\b/gi
// Beer strength variants (Mild/Strong/Magnum) fold into the parent brand —
// one "Tuborg" tile carries M-/ST- prefixed chips instead of two tiles.
const STRIP_BEER_VARIANT = /\s*\b(mild|strong|magnum)\b/gi
export const cleanName = (s) =>
  String(s || '').replace(STRIP_SIZE, ' ').replace(STRIP_SUFFIX, ' ').replace(STRIP_BEER_VARIANT, ' ').replace(/\s+/g, ' ').trim()

// Key is space-insensitive so 'Kingfisher' and 'King Fisher' still fold.
export const brandKey = (item) =>
  cleanName(item.bottle_name || item.name).toLowerCase().replace(/\s+/g, '')

// Peg-popup grouping — one brand across differently-spelled SKUs.
// Strips generic family words from the brand portion so '8 Pm Whisky 180ml'
// and '8PM' fold together, but prefixes the family itself so 'McDowell No1
// Whisky' and 'McDowell No1 Rum' remain separate popups.
const STRIP_FAMILY_WORDS = /\s*\b(whisky|whiskey|scotch|bourbon|rum|vodka|gin|brandy|beer|wine|lager|ale|tequila|liquor)\b/gi
export const pegBrandKey = (item) => {
  const src = item.bottle_name || item.name
  const fam = liquorFamilyOf(item).toLowerCase()
  const cleaned = cleanName(src).replace(STRIP_FAMILY_WORDS, ' ').replace(/\s+/g, ' ').trim()
  const base = (cleaned || cleanName(src)).toLowerCase().replace(/\s+/g, '')
  return `${fam}|${base}`
}

// items → [{ key, label, items, bottles, minPrice, sizeCount }]
// bottles[] groups pours by source bottle (inventory_item_id) sorted by
// size — the popup renders one section per bottle with that bottle's stock.
export const groupByBrand = (items) => {
  const map = new Map()
  items.forEach(item => {
    const key = pegBrandKey(item) || `item-${item.id}`
    let g = map.get(key)
    if (!g) { g = { key, items: [], bottles: new Map() }; map.set(key, g) }
    g.items.push(item)
    const bKey = item.inventory_item_id ?? `none-${item.id}`
    let b = g.bottles.get(bKey)
    if (!b) {
      b = {
        id: item.inventory_item_id,
        name: item.bottle_display_name || item.bottle_name || '',
        sizeMl: Number(item.bottle_size_ml) || 0,
        stock: item.counter_stock,
        store: item.store_stock,
        items: [],
      }
      g.bottles.set(bKey, b)
    }
    b.items.push(item)
  })
  return [...map.values()].map(g => {
    const bottles = [...g.bottles.values()].sort((a, b) => a.sizeMl - b.sizeMl)
    bottles.forEach(b =>
      b.items.sort((x, y) => (x.peg_size_ml || x.bottle_size_ml || 0) - (y.peg_size_ml || y.bottle_size_ml || 0))
    )
    // Tile chips iterate g.items directly — order small→big here too, else
    // SQL name order puts '180ML' before '90ML'. Unknown sizes go last.
    g.items.sort((x, y) =>
      (x.peg_size_ml || x.bottle_size_ml || Number.MAX_SAFE_INTEGER) -
      (y.peg_size_ml || y.bottle_size_ml || Number.MAX_SAFE_INTEGER)
    )
    const prices = g.items.map(i => Number(i.price)).filter(p => p > 0)
    // Label = shortest bottle name stripped of size; falls back to item name.
    const names = bottles.map(b => b.name).filter(Boolean)
    const raw = names.sort((a, b) => a.length - b.length)[0] || g.items[0]?.name || ''
    const label = cleanName(raw) || raw.trim() || g.key
    const sizes = [...new Set(g.items.map(i => Number(i.peg_size_ml)).filter(Boolean))].sort((a, b) => a - b)
    const first = g.items[0]
    return {
      key: g.key,
      label,
      items: g.items,
      bottles,
      sizes,
      family: liquorFamilyOf(first),
      minPrice: prices.length ? Math.min(...prices) : 0,
      sizeCount: g.items.length,
    }
  }).sort((a, b) =>
    (LIQUOR_FAMILY_ORDER.indexOf(a.family) - LIQUOR_FAMILY_ORDER.indexOf(b.family))
    || a.label.localeCompare(b.label)
  )
}

// Food rail groups — VIRTUAL categories. The rail shows one button per
// group ('grp:<key>'); selecting it filters the grid to every item whose
// real category name classifies into that group. Name-derived — there is
// no veg flag in the schema. Order matters: 'NON VEG' contains 'VEG',
// so it must be checked first.
export const classifyFoodCat = (name) => {
  const n = (name || '').toUpperCase()
  if (n.includes('NON VEG')) return 'nonveg'
  if (n.includes('VEG')) return 'veg'
  if (n.includes('EGG') || n.includes('BIRYANI')) return 'nonveg'
  if (n.includes('ROTI') || n.includes('NAAN')) return 'roti'
  // Catch-all 'Food' cat (mixed-dish registries like deepali) gets its own
  // rail group instead of being misfiled under Snacks.
  if (n === 'FOOD' || n === 'FOODS' || n === 'FOOD ITEMS') return 'food'
  return 'snacks'
}

export const FOOD_GROUP_DEFS = [
  { key: 'food', label: 'Food', icon: '🍽️' },
  { key: 'veg', label: 'Veg', icon: '🥬' },
  { key: 'nonveg', label: 'Non-Veg', icon: '🍗' },
  { key: 'snacks', label: 'Snacks', icon: '🍟' },
  { key: 'roti', label: 'Roti / Naan', icon: '🫓' },
]

// foodCats (non-liquor categories) -> { groupKey: Set<categoryId> }.
export const foodGroupCatIds = (foodCats) => {
  const map = {}
  foodCats.forEach(c => {
    const key = classifyFoodCat(c.name)
    ;(map[key] = map[key] || new Set()).add(c.id)
  })
  return map
}

// Bar rail groups — VIRTUAL categories, excise_class-driven. Labels are
// cashier terms; the class underneath matches the excise register.
//   spirits → Hard Liquor · fermented → Beer · wine → Wine · mild → Mild
//   mml → MML (country liquor — deepali licenses under this class)
// Non-liquor bar-counter cats are name-matched in (CIGARETTES/BEVERAGES/
// COLD DRINKS).
export const BAR_EXTRA_CAT_NAMES = { CIGARETTES: 'cigs', BEVERAGES: 'cold', 'COLD DRINKS': 'cold' }

export const isBarExtraCat = (name) => !!BAR_EXTRA_CAT_NAMES[(name || '').toUpperCase()]

export const classifyBarCat = (exciseClass, name) => {
  const n = (name || '').toUpperCase()
  if (BAR_EXTRA_CAT_NAMES[n]) return BAR_EXTRA_CAT_NAMES[n]
  const e = (exciseClass || '').toLowerCase()
  if (e === 'spirits') return 'hard'
  if (e === 'fermented') return 'beer'
  if (e === 'wine') return 'wine'
  if (e === 'mild') return 'mild'
  if (e === 'mml') return 'mml'
  if (n.includes('BEER')) return 'beer'   // empty-cat name fallback
  return 'other'
}

export const BAR_GROUP_DEFS = [
  { key: 'hard', label: 'Hard Liquor', icon: '🥃' },
  { key: 'beer', label: 'Beer', icon: '🍺' },
  { key: 'wine', label: 'Wine', icon: '🍷' },
  { key: 'mild', label: 'Mild & Breezer', icon: '🥤' },
  { key: 'mml', label: 'MML', icon: '🍶' },
  { key: 'cigs', label: 'Cigarettes', icon: '🚬' },
  { key: 'cold', label: 'Cold Drinks', icon: '🧊' },
  { key: 'other', label: 'Other', icon: '🍹' },
]

// categories + liquorCatIds + items -> { groupKey: Set<categoryId> }.
// A cat's dominant excise_class decides its group; extras are name-matched.
export const barGroupCatIds = (categories, liquorCatIds, items) => {
  const map = {}
  const push = (key, id) => { (map[key] = map[key] || new Set()).add(id) }
  categories.forEach(c => {
    const extra = BAR_EXTRA_CAT_NAMES[(c.name || '').toUpperCase()]
    if (extra) { push(extra, c.id); return }
    if (!liquorCatIds.has(c.id)) return   // food cat — not bar-side
    const tally = {}
    items.forEach(i => {
      if (i.category_id === c.id && i.is_available && i.excise_class) {
        tally[i.excise_class] = (tally[i.excise_class] || 0) + 1
      }
    })
    const dominant = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] || null
    push(classifyBarCat(dominant, c.name), c.id)
  })
  return map
}

export const TABLE_STATUS_COLORS = {
  available: 'bg-white border-2 border-gray-200',
  occupied: 'bg-emerald-600 border-2 border-emerald-800',
  billing: 'bg-red-600 border-2 border-red-800',
  reserved: 'bg-blue-600 border-2 border-blue-800',
  inactive: 'bg-gray-100 border-2 border-dashed border-gray-300 opacity-50',
}

export const TABLE_STATUS_TEXT = {
  available: { color: '#111827', bg: '#f3f4f6' },
  occupied: { color: '#ffffff', bg: 'rgba(255,255,255,0.2)' },
  billing: { color: '#ffffff', bg: 'rgba(255,255,255,0.2)' },
  reserved: { color: '#ffffff', bg: 'rgba(255,255,255,0.2)' },
  inactive: { color: '#6b7280', bg: '#e5e7eb' },
}


// Search-result ladder: rows sharing a pegBrandKey stay
// adjacent and order small->large by pour/bottle size - pegs read
// 30 -> 60 -> 90, then 180 ml / bottles last. Groups keep filtered order.
export const mlLadderSort = (items) => {
  const groupIdx = new Map()
  items.forEach((item, n) => {
    const k = pegBrandKey(item)
    if (!groupIdx.has(k)) groupIdx.set(k, n)
  })
  const mlOf = (i) => Number(i.peg_size_ml) || Number(i.bottle_size_ml) || Number.MAX_SAFE_INTEGER
  return items.slice().sort((a, b) => {
    const ka = pegBrandKey(a), kb = pegBrandKey(b)
    if (ka !== kb) return groupIdx.get(ka) - groupIdx.get(kb)
    return mlOf(a) - mlOf(b)
  })
}

export const mlFromName = (s) => {
  const m = /(\d+)\s*ml/i.exec(String(s || ''))
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER
}

// Report-side ladder: report rows carry item_name strings only, so ml is
// parsed from the name. Same-brand rows stay adjacent (small→big ml inside)
// like the POS tile ladder; each brand group ranks by its BEST member under
// the caller's comparator (e.g. revenue DESC → the group lands where its
// top-selling size would have landed).
export const brandRowsSort = (rows, { name = r => r.item_name, ml = r => mlFromName(name(r)), cmp = () => 0 } = {}) => {
  const groups = new Map()
  const order = []
  rows.forEach(r => {
    const k = pegBrandKey({ name: name(r) }) || `row-${order.length}`
    if (!groups.has(k)) { groups.set(k, []); order.push(k) }
    groups.get(k).push(r)
  })
  const best = new Map()
  for (const [k, items] of groups) best.set(k, items.slice().sort(cmp)[0])
  order.sort((ka, kb) => cmp(best.get(ka), best.get(kb)))
  return order.flatMap(k => groups.get(k).slice().sort((a, b) => ml(a) - ml(b)))
}

// ---------- Report brand-fold ----------
// One row per brand: same-name 30/90/180 variants collapse into a brand row
// whose sizes[] keeps each variant's qty/amount — renders '30×1 · 90×2'.
// Hooks let panels carry extra per-row fields (cost/margin) into the fold:
//   name(r)  → display/name source (default r.item_name)
//   ml(r)    → size in ml (default parsed from name; pass bottle_size_ml when present)
//   qty(r), amt(r) → folded totals
//   extra(b, r) → let caller merge extra fields (e.g. cost, ml_sold) into b
const NO_ML = Number.MAX_SAFE_INTEGER
export const foldBrands = (rows, { name = r => r.item_name, ml = r => mlFromName(name(r)), qty = r => r.qty_sold, amt = r => r.revenue, extra = null } = {}) => {
  const order = []
  const map = new Map()
  for (const r of rows) {
    const n = name(r) || ''
    const k = pegBrandKey({ name: n }) || `n:${String(n).toLowerCase()}`
    let b = map.get(k)
    if (!b) { b = { key: k, label: '', sizes: [], items: [], qty: 0, revenue: 0 }; map.set(k, b); order.push(k) }
    const q = qty(r) || 0
    const a = amt(r) || 0
    b.sizes.push({ ml: ml(r), qty: q, revenue: a })
    b.items.push(r)
    b.qty += q
    b.revenue += a
    const lbl = cleanName(n) || n
    if (!b.label || lbl.length < b.label.length) b.label = lbl
    if (extra) extra(b, r)
  }
  const list = order.map(k => map.get(k))
  list.forEach(b => b.sizes.sort((x, y) => x.ml - y.ml))
  return list
}

// '30×1 · 90×2 · 180×3' — rows with no ml token contribute nothing; all-no-ml
// folds show '—' (food items, un-sized SKUs).
export const sizesText = (b) => {
  const parts = b.sizes.filter(s => s.ml !== NO_ML).map(s => `${s.ml}×${s.qty}`)
  return parts.length ? parts.join(' · ') : '—'
}
