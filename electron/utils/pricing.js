// electron/utils/pricing.js
// Pricing calculation utilities for liquor items.

// Primary peg-price suggestion: proportional to the bottle's counter rate
// (menu_items.price of the sealed row) — pours inherit the same ₹/ml card,
// floored at cost/ml so a suggestion can never sit below the pour's cost.
// Returns 0 when there is no bottle price to anchor to.
function suggestPegPrice(bottlePrice, bottleSizeMl, pegSizeMl, costPerUnit) {
  const bml = Number(bottleSizeMl), peg = Number(pegSizeMl), bp = Number(bottlePrice)
  if (!(bml > 0) || !(peg > 0) || !(bp > 0)) return 0
  const costFloor = Number(costPerUnit) > 0 ? (Number(costPerUnit) / bml) * peg : 0
  return Math.max(Math.ceil(costFloor), Math.round((bp / bml) * peg))
}

// Legacy fallback: cost + commission margin, for bottles that have no
// sealed menu price yet. commission_value is stored per item; it is only a
// suggestion parameter — it never bills or deducts anything.
function calculateSellingPrice(costPerUnit, bottleSize, pegSizeMl, commissionType, commissionValue) {
  // Cost per ml
  const costPerMl = costPerUnit / bottleSize

  // Cost for this peg
  const pegCost = costPerMl * pegSizeMl

  // Apply commission
  let sellingPrice
  if (commissionType === 'percent') {
    sellingPrice = pegCost * (1 + commissionValue / 100)
  } else {
    // fixed commission is per bottle, scale to peg
    const commissionPerMl = commissionValue / bottleSize
    const pegCommission = commissionPerMl * pegSizeMl
    sellingPrice = pegCost + pegCommission
  }

  return Math.round(sellingPrice)
}

module.exports = { calculateSellingPrice, suggestPegPrice }
