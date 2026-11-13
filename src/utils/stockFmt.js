// src/utils/stockFmt.js
// Shared bottle-stock display format — THE one layout for liquor counts:
// "4 + 280ml" = 4 sealed bottles + 280ml left in the open bottle.
// Falls back to a raw decimal only when the size is unknown or the
// quantity is negative (data-flag rows keep their numeric shape).

export function fmtBtlMl(itemOrSize, qty) {
  const size = typeof itemOrSize === 'object' && itemOrSize !== null
    ? Number(itemOrSize.bottle_size_ml) || 0
    : Number(itemOrSize) || 0
  const n = Number(qty) || 0
  if (n < 0 || !size) return n.toFixed(2)
  let full = Math.floor(n + 1e-9)
  let open = Math.round((n - full) * size)
  // Fraction that rounds up to a whole bottle carries into the count —
  // '1 + 750ml' of a 750ml bottle reads as '2'.
  if (open >= size) { full += 1; open = 0 }
  return open > 0 ? `${full} + ${open}ml` : `${full}`
}

export default fmtBtlMl
