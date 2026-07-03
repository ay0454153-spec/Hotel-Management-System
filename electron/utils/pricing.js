// electron/utils/pricing.js
// Pricing calculation utility for liquor items with commission/margin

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

module.exports = { calculateSellingPrice }
