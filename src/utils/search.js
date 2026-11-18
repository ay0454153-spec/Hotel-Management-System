// Shared text matcher — every search box in the app rolls the same
// predicate so a typed word behaves identically everywhere.
// trim() is baked in: stray whitespace (barcode paste, fast typing) must
// never silently empty a result list. Substring (includes) matching —
// "stag" finds "Royal Stag", "750" finds a 750ml size token.
export const matches = (q, ...fields) => {
  const t = String(q || '').trim().toLowerCase()
  if (!t) return true
  return fields.some((f) => String(f || '').toLowerCase().includes(t))
}
