// Shared POS helpers/constants — extracted verbatim from TablesPOS.jsx so
// TablesScreen, PosScreen and the pos/* components all use one source.

export function fmtPrice(n, sym = '₹') { return `${sym}${Number(n || 0).toFixed(2)}` }

export const LIQUOR_FAMILY_ORDER = ['Whisky', 'Rum', 'Beer', 'Vodka', 'Wine', 'Brandy', 'Gin', 'Other']

export const LIQUOR_FAMILY_META = {
  Whisky: { chip: 'bg-amber-100 text-amber-800 border-amber-200', accent: 'text-amber-700' },
  Rum: { chip: 'bg-rose-100 text-rose-800 border-rose-200', accent: 'text-rose-700' },
  Beer: { chip: 'bg-emerald-100 text-emerald-800 border-emerald-200', accent: 'text-emerald-700' },
  Vodka: { chip: 'bg-sky-100 text-sky-800 border-sky-200', accent: 'text-sky-700' },
  Wine: { chip: 'bg-purple-100 text-purple-800 border-purple-200', accent: 'text-purple-700' },
  Brandy: { chip: 'bg-orange-100 text-orange-800 border-orange-200', accent: 'text-orange-700' },
  Gin: { chip: 'bg-teal-100 text-teal-800 border-teal-200', accent: 'text-teal-700' },
  Other: { chip: 'bg-gray-100 text-gray-700 border-gray-200', accent: 'text-gray-600' },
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

// Extract brand name from item name (strip size suffix)
export const getBrandName = (itemName) =>
  itemName
    .replace(' 60ml', '')
    .replace(' 90ml', '')
    .replace(' 180ml', '')
    .replace(' 330ml', '')
    .replace(' 375ml', '')
    .replace(' 500ml', '')
    .replace(' 650ml', '')
    .replace(' 750ml', '')
    .replace(' 1000ml', '')
    .trim()

export const TABLE_STATUS_COLORS = {
  available: 'bg-white border-2 border-gray-200',
  occupied: 'bg-red-600 border-2 border-red-800',
  billing: 'bg-yellow-500 border-2 border-yellow-700',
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
