// Shared unit helpers — smart quantity display + Indian excise case sizes.
// Case counts verified against CSBC/Telangana/MH excise landing-price lists:
// case count is fixed by BOTTLE SIZE (750ml→12, 375ml→24, 180ml→48…).

export const CASE_SIZE_BY_ML = {
  2000: 6,
  1000: 12, 900: 12,
  750: 12, 720: 12, 700: 12,
  500: 24,  // beer can/bottle — Telangana+Odisha lists: 24/case
  440: 24, 400: 24, 375: 24, 360: 24, 355: 24, 350: 24, 340: 24,
  330: 24, 325: 24, 300: 24, 280: 24, 275: 24, 250: 24, 220: 24,
  200: 24, 187: 24,
  180: 48, 170: 48, 150: 48, 125: 48, 120: 48,
}

// Brand/origin exceptions where the standard table lies.
export function caseSizeFor(bottleMl, { name = '', origin = '' } = {}) {
  const ml = Number(bottleMl) || 0
  const n = String(name).toLowerCase()
  if (ml === 200 && n.includes('jameson')) return 30 // Jameson 200ml packs 30
  if (ml === 330 && String(origin || '').toLowerCase() === 'imp') return 12 // Corona/Heineken imports
  return CASE_SIZE_BY_ML[ml] || null
}

const trimNum = (n) => String(Math.round(n * 100) / 100)

// Smart stock quantity display — folds to the bigger unit when clean:
// 2500 gm -> "2.5 kg", 450 gm -> "450 gm", 1500 ml -> "1.5 L",
// 3 piece -> "3 pcs". Unknown units pass through.
export function fmtQty(qty, unit) {
  const n = Number(qty)
  if (!isFinite(n)) return '—'
  const u = String(unit || '').trim().toLowerCase()
  switch (u) {
    case 'gm': case 'g': case 'gram': case 'grams':
      return Math.abs(n) >= 1000 ? `${trimNum(n / 1000)} kg` : `${trimNum(n)} gm`
    case 'kg': case 'kilo': case 'kilos':
      return `${trimNum(n)} kg`
    case 'ml':
      return Math.abs(n) >= 1000 ? `${trimNum(n / 1000)} L` : `${trimNum(n)} ml`
    case 'l': case 'ltr': case 'litre': case 'liter': case 'liters': case 'litres':
      return `${trimNum(n)} L`
    case 'piece': case 'pieces': case 'pc': case 'pcs': case 'nos': case 'nag': case 'nags': case 'pic':
      return `${trimNum(n)} pcs`
    case 'dozen':
      return `${trimNum(n)} dz`
    default:
      return `${trimNum(n)} ${unit || 'units'}`
  }
}
