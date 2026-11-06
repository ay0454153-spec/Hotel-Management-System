// src/utils/recipePicker.js — ingredient-picker ordering for Item Recipes.
//
// One inventory table holds raw materials AND sellable packaged goods AND
// dish-shadow bookkeeping rows. Without classification the picker grouped
// everything alphabetically, so CIGARETTES/BEVERAGES sat above Vegetables.
//
// Buckets (menu-item fields come from the inventory:getAll projection):
//   shadow   — dish_link > 0: sellable-dish bookkeeping row. Not stockable
//              material; Kitchen Stock hides it → excluded from the picker.
//   sellable — menu_item_id set (a menu item sells this unit directly:
//              cigarettes, soda, water). Kept searchable but parked in a
//              bottom group so they never bury real materials.
//   material — everything else non-liquor. The real picker content.
//
// Ordering: "Used in recipes" (frequency-ranked across all recipes) →
// material categories A→Z → "Sellable / packaged goods" last.

export function materialKind(inv) {
  if (!inv || inv.is_liquor) return 'skip'
  if (Number(inv.dish_link) > 0) return 'shadow'
  if (inv.menu_item_id) return 'sellable'
  return 'material'
}

const fmtQty = (n) => (n === null || n === undefined || !Number.isFinite(Number(n))
  ? '—' : String(Math.round(Number(n) * 100) / 100))

function toOpt(inv, group) {
  return {
    id: inv.id,
    label: (inv.display_name || '').trim() || inv.name,
    group,
    sub: inv.consumption_unit || inv.unit || '',
    right: `have ${fmtQty(inv.store_stock)} ${inv.consumption_unit || inv.unit || ''}`.trim(),
    inv,
  }
}

// used: Map<inventory_item_id, count> — how many recipes consume each item.
export function buildMaterialOptions(inventory, { used = new Map() } = {}) {
  const usedList = [], materials = [], sellables = []
  for (const inv of inventory || []) {
    const kind = materialKind(inv)
    if (kind === 'skip' || kind === 'shadow') continue
    if (kind === 'sellable') { sellables.push(inv); continue }
    if ((used.get(Number(inv.id)) || 0) > 0) usedList.push(inv)
    else materials.push(inv)
  }

  usedList.sort((a, b) =>
    (used.get(Number(b.id)) - used.get(Number(a.id))) ||
    ((a.display_name || '').trim() || a.name).localeCompare((b.display_name || '').trim() || b.name))

  materials.sort((a, b) =>
    (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name))

  sellables.sort((a, b) => a.name.localeCompare(b.name))

  return [
    ...usedList.map(inv => toOpt(inv, 'Used in recipes')),
    ...materials.map(inv => toOpt(inv, inv.category || 'Other')),
    ...sellables.map(inv => toOpt(inv, 'Sellable / packaged goods')),
  ]
}

// Category suggestions for the inline "New raw material" dialog — only real
// material categories, most-used first (sellables/shadows don't set a trend).
export function materialCategories(inventory) {
  const counts = new Map()
  for (const inv of inventory || []) {
    if (materialKind(inv) !== 'material') continue
    const c = (inv.category || '').trim()
    if (c) counts.set(c, (counts.get(c) || 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([c]) => c)
}
