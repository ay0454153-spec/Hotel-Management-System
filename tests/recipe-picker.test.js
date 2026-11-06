// tests/recipe-picker.test.js — src/utils/recipePicker.js
// Verifies the ingredient picker never buries real materials under sellable
// packaged goods (cigarettes/sodas), excludes dish shadows and liquor, and
// ranks recipe-proven materials first.
import { materialKind, buildMaterialOptions, materialCategories } from '../src/utils/recipePicker.js'

const inv = (o) => ({
  id: 0, name: '', display_name: '', category: '', unit: 'GM',
  consumption_unit: 'GM', store_stock: 10, is_liquor: 0,
  menu_item_id: null, dish_link: 0, ...o,
})

const labels = (opts) => opts.map(o => o.label)
const groups = (opts) => [...new Set(opts.map(o => o.group))]

describe('materialKind', () => {
  it('classifies plain stock rows as material', () => {
    expect(materialKind(inv({ category: 'Vegetables' }))).toBe('material')
  })

  it('liquor is skipped entirely (bar pours live in Bar Stock)', () => {
    expect(materialKind(inv({ is_liquor: 1 }))).toBe('skip')
  })

  it('sellable packaged goods (menu-linked whole units) → sellable', () => {
    // cigarettes/soda linked to a menu item (peg_size_ml IS NULL)
    expect(materialKind(inv({ menu_item_id: 42 }))).toBe('sellable')
  })

  it('dish shadows (kitchen-side menu link) → shadow', () => {
    expect(materialKind(inv({ dish_link: 1, menu_item_id: 7 }))).toBe('shadow')
  })
})

describe('buildMaterialOptions', () => {
  const stock = [
    inv({ id: 1, name: 'Cigarette Classic', category: 'Cigarettes', unit: 'PIECE', menu_item_id: 91 }),
    inv({ id: 2, name: 'Soda 250ml', category: 'Beverages', unit: 'PIECE', menu_item_id: 92 }),
    inv({ id: 3, name: 'Onion', category: 'Vegetables' }),
    inv({ id: 4, name: 'Refined Oil', category: 'Oil' }),
    inv({ id: 5, name: 'Garam Masala', category: 'Spices' }),
    inv({ id: 6, name: 'Shadow Dish Row', category: 'Food', dish_link: 1, menu_item_id: 93 }),
    inv({ id: 7, name: 'Whisky 750', category: 'Whisky', is_liquor: 1 }),
  ]

  it('excludes shadows and liquor completely', () => {
    const opts = buildMaterialOptions(stock)
    expect(labels(opts)).not.toContain('Shadow Dish Row')
    expect(labels(opts)).not.toContain('Whisky 750')
  })

  it('materials sort by category A→Z, ahead of sellables', () => {
    const opts = buildMaterialOptions(stock)
    expect(labels(opts)).toEqual(['Refined Oil', 'Garam Masala', 'Onion', 'Cigarette Classic', 'Soda 250ml'])
    expect(groups(opts)).toEqual(['Oil', 'Spices', 'Vegetables', 'Sellable / packaged goods'])
  })

  it('recipe-used materials lead under "Used in recipes", frequency-ranked', () => {
    const used = new Map([[4, 3], [5, 7]])          // oil in 3 recipes, masala in 7
    const opts = buildMaterialOptions(stock, { used })
    expect(labels(opts).slice(0, 2)).toEqual(['Garam Masala', 'Refined Oil'])
    expect(groups(opts)[0]).toBe('Used in recipes')
    // Used items are not repeated in their category group
    expect(labels(opts).filter(l => l === 'Garam Masala')).toHaveLength(1)
    // Onion unused → stays in Vegetables; sellables still last
    expect(labels(opts).at(-2)).toBe('Cigarette Classic')
    expect(groups(opts).at(-1)).toBe('Sellable / packaged goods')
  })

  it('sellables stay in the list (reachable via search) even when used', () => {
    const used = new Map([[1, 2]])
    const opts = buildMaterialOptions(stock, { used })
    expect(labels(opts)).toContain('Cigarette Classic')
    expect(opts.find(o => o.label === 'Cigarette Classic').group).toBe('Sellable / packaged goods')
  })

  it('keeps stock context on the right side', () => {
    const opt = buildMaterialOptions([inv({ id: 9, name: 'Onion', store_stock: 2.5, consumption_unit: 'KG' })])[0]
    expect(opt.right).toBe('have 2.5 KG')
  })
})

describe('materialCategories', () => {
  it('returns only real material categories, most-common first', () => {
    const cats = materialCategories([
      inv({ category: 'Vegetables' }), inv({ category: 'Vegetables' }),
      inv({ category: 'Spices' }),
      inv({ category: 'Cigarettes', menu_item_id: 1 }),
      inv({ category: 'Food', dish_link: 2 }),
    ])
    expect(cats).toEqual(['Vegetables', 'Spices'])
  })

  it('empty inventory → empty list', () => {
    expect(materialCategories([])).toEqual([])
  })
})
