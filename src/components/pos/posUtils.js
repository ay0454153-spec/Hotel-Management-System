// Shared POS helpers/constants — extracted verbatim from TablesPOS.jsx so
// TablesScreen, PosScreen and the pos/* components all use one source.

export function fmtPrice(n, sym = '₹') { return `${sym}${Number(n || 0).toFixed(2)}` }

export const LIQUOR_FAMILY_ORDER = ['Whisky', 'Rum', 'Beer', 'Vodka', 'Wine', 'Brandy', 'Gin', 'Other']

export const LIQUOR_FAMILY_META = {
  Whisky: { chip: 'bg-amber-100 text-amber-800 border-amber-200', accent: 'text-amber-700', solid: 'bg-amber-500 hover:bg-amber-600 text-white', tile: 'border-l-amber-500' },
  Rum: { chip: 'bg-rose-100 text-rose-800 border-rose-200', accent: 'text-rose-700', solid: 'bg-rose-500 hover:bg-rose-600 text-white', tile: 'border-l-rose-500' },
  Beer: { chip: 'bg-emerald-100 text-emerald-800 border-emerald-200', accent: 'text-emerald-700', solid: 'bg-emerald-600 hover:bg-emerald-700 text-white', tile: 'border-l-emerald-500' },
  Vodka: { chip: 'bg-sky-100 text-sky-800 border-sky-200', accent: 'text-sky-700', solid: 'bg-sky-500 hover:bg-sky-600 text-white', tile: 'border-l-sky-500' },
  Wine: { chip: 'bg-purple-100 text-purple-800 border-purple-200', accent: 'text-purple-700', solid: 'bg-purple-500 hover:bg-purple-600 text-white', tile: 'border-l-purple-500' },
  Brandy: { chip: 'bg-orange-100 text-orange-800 border-orange-200', accent: 'text-orange-700', solid: 'bg-orange-500 hover:bg-orange-600 text-white', tile: 'border-l-orange-500' },
  Gin: { chip: 'bg-teal-100 text-teal-800 border-teal-200', accent: 'text-teal-700', solid: 'bg-teal-500 hover:bg-teal-600 text-white', tile: 'border-l-teal-500' },
  Other: { chip: 'bg-gray-100 text-gray-700 border-gray-200', accent: 'text-gray-600', solid: 'bg-gray-500 hover:bg-gray-600 text-white', tile: 'border-l-gray-400' },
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
const cleanName = (s) =>
  String(s || '').replace(STRIP_SIZE, ' ').replace(STRIP_SUFFIX, ' ').replace(STRIP_BEER_VARIANT, ' ').replace(/\s+/g, ' ').trim()

// Key is space-insensitive so 'Kingfisher' and 'King Fisher' still fold.
export const brandKey = (item) =>
  cleanName(item.bottle_name || item.name).toLowerCase().replace(/\s+/g, '')

// items → [{ key, label, items, bottles, minPrice, sizeCount }]
// bottles[] groups pours by source bottle (inventory_item_id) sorted by
// size — the popup renders one section per bottle with that bottle's stock.
export const groupByBrand = (items) => {
  const map = new Map()
  items.forEach(item => {
    const key = brandKey(item) || `item-${item.id}`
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
      family: normalizeLiquorFamily(first?.liquor_family || first?.category_name || first?.name || ''),
      minPrice: prices.length ? Math.min(...prices) : 0,
      sizeCount: g.items.length,
    }
  }).sort((a, b) => a.label.localeCompare(b.label))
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
  return 'snacks'
}

export const FOOD_GROUP_DEFS = [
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
// Non-liquor bar-counter cats are name-matched in (CIGARETTES/BEVERAGES).
export const BAR_EXTRA_CAT_NAMES = { CIGARETTES: 'cigs', BEVERAGES: 'cold' }

export const isBarExtraCat = (name) => !!BAR_EXTRA_CAT_NAMES[(name || '').toUpperCase()]

export const classifyBarCat = (exciseClass, name) => {
  const n = (name || '').toUpperCase()
  if (BAR_EXTRA_CAT_NAMES[n]) return BAR_EXTRA_CAT_NAMES[n]
  const e = (exciseClass || '').toLowerCase()
  if (e === 'spirits') return 'hard'
  if (e === 'fermented') return 'beer'
  if (e === 'wine') return 'wine'
  if (e === 'mild') return 'mild'
  if (n.includes('BEER')) return 'beer'   // empty-cat name fallback
  return 'other'
}

export const BAR_GROUP_DEFS = [
  { key: 'hard', label: 'Hard Liquor', icon: '🥃' },
  { key: 'beer', label: 'Beer', icon: '🍺' },
  { key: 'wine', label: 'Wine', icon: '🍷' },
  { key: 'mild', label: 'Mild & Breezer', icon: '🥤' },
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
