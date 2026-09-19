// services/stock/RecipeService.js
// Recipe/BOM engine: Menu Item -> Recipe -> Ingredients -> Raw Material
// (inventory_items). Kitchen stock is tracked in each item's
// consumption_unit (GM/ML/Piece...); purchases convert via conversion_qty.
//
// Consumption trigger is ISOLATED: consumeForMenuItem is exposed for the
// billing flow to call when the client enables it — it is NOT wired to
// KOT/Bar (those remain stock-safe by design).
const { BaseService } = require('../commercial/BaseService');
const { StockService } = require('./StockService');

// Normalize a unit label to a canonical base + scale to that base.
// Weight -> gm, volume -> ml, count -> piece.
const UNIT_BASE = {
  gm: { base: 'gm', factor: 1 }, g: { base: 'gm', factor: 1 },
  kg: { base: 'gm', factor: 1000 },
  ml: { base: 'ml', factor: 1 },
  l: { base: 'ml', factor: 1000 }, ltr: { base: 'ml', factor: 1000 }, litre: { base: 'ml', factor: 1000 }, liter: { base: 'ml', factor: 1000 },
  piece: { base: 'piece', factor: 1 }, pc: { base: 'piece', factor: 1 },
  nos: { base: 'piece', factor: 1 }, pic: { base: 'piece', factor: 1 },
  nag: { base: 'piece', factor: 1 }, nags: { base: 'piece', factor: 1 },
};

function unitInfo(unit) {
  const u = String(unit || '').trim().toLowerCase();
  return UNIT_BASE[u] || null;
}

// Canonical unit normalization for traceability. Client data uses the
// spelling variants 'bottel'/'bottal' for bottle — all 53 affected rows are
// 180ml liquor bottles whose raw-material record carries purchase_unit=
// bottel, conversion_qty=180, consumption_unit=ML. Normalize to BOTTLE; the
// bottle->ML bridge is data-driven via conversion_qty, never invented.
const UNIT_CANONICAL = {
  bottel: 'BOTTLE', bottal: 'BOTTLE', bottle: 'BOTTLE', btl: 'BOTTLE',
};
function normalizeUnit(unit) {
  const u = String(unit || '').trim().toLowerCase();
  return UNIT_CANONICAL[u] || String(unit || '').trim();
}

// Convert `qty` expressed in `fromUnit` into `toUnit`. Returns null when
// the units are incompatible (different bases or unknown units).
function convertUnit(qty, fromUnit, toUnit) {
  const q = Number(qty);
  if (!Number.isFinite(q)) return null;
  const from = unitInfo(fromUnit);
  const to = unitInfo(toUnit);
  if (!from || !to) {
    // Unknown units — only equal labels are convertible.
    return String(fromUnit).trim().toLowerCase() === String(toUnit).trim().toLowerCase() ? q : null;
  }
  if (from.base !== to.base) return null;
  return q * from.factor / to.factor;
}

class RecipeService extends BaseService {
  constructor(db) {
    super(db);
    this.stockService = new StockService(db);
  }

  // ---- CRUD ----
  getRecipeForMenuItem(menuItemId) {
    const recipe = this._one(
      'SELECT * FROM recipes WHERE menu_item_id = ? AND is_active = 1',
      [menuItemId]
    );
    if (!recipe) return null;
    const ingredients = this._all(
      `SELECT ri.*, ii.name as item_name, ii.store_stock, ii.counter_stock,
              ii.consumption_unit, ii.purchase_unit, ii.conversion_qty, ii.cost_per_unit
       FROM recipe_ingredients ri
       LEFT JOIN inventory_items ii ON ri.inventory_item_id = ii.id
       WHERE ri.recipe_id = ? ORDER BY ri.sort_order, ri.id`,
      [recipe.id]
    );
    return { ...recipe, ingredients };
  }

  upsertRecipe(menuItemId, { name = '', source = '', source_item_id = null, ingredients = [] }) {
    const existing = this._one('SELECT id FROM recipes WHERE menu_item_id = ?', [menuItemId]);
    let recipeId;
    if (existing) {
      recipeId = existing.id;
      this._exec(
        "UPDATE recipes SET name=?, source=?, source_item_id=?, is_active=1, updated_at=datetime('now','localtime') WHERE id=?",
        [name, source, source_item_id, recipeId]
      );
      this._exec('DELETE FROM recipe_ingredients WHERE recipe_id = ?', [recipeId]);
    } else {
      this._exec(
        'INSERT INTO recipes (menu_item_id, name, source, source_item_id) VALUES (?, ?, ?, ?)',
        [menuItemId, name, source, source_item_id]
      );
      recipeId = this._one('SELECT last_insert_rowid() as id').id;
    }
    const ins = this.db.prepare(
      'INSERT INTO recipe_ingredients (recipe_id, inventory_item_id, quantity, unit, source_name, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
    );
    ingredients.forEach((ing, i) => {
      ins.run([recipeId, ing.inventory_item_id || null, Number(ing.quantity) || 0, ing.unit || '', ing.source_name || '', i]);
    });
    ins.free();
    return this.getRecipeForMenuItem(menuItemId);
  }

  deleteRecipe(recipeId) {
    this._exec('DELETE FROM recipe_ingredients WHERE recipe_id = ?', [recipeId]);
    this._exec('DELETE FROM recipes WHERE id = ?', [recipeId]);
    return { success: true };
  }

  // ---- Resolution ----
  // Required quantity of each ingredient (in the item's consumption unit)
  // to produce `servings` of the menu item.
  theoreticalConsumption(menuItemId, servings = 1) {
    const recipe = this.getRecipeForMenuItem(menuItemId);
    if (!recipe) return { menu_item_id: menuItemId, servings, ingredients: [], has_recipe: false };
    const ingredients = recipe.ingredients.map((ing) => {
      const stockUnit = ing.consumption_unit || ing.unit || 'piece';
      const qty = (Number(ing.quantity) || 0) * servings;
      // If the recipe unit is the item's purchase unit (e.g. BOTTLE), bridge
      // to the consumption unit via conversion_qty — the source data's own
      // bottle-size, not an invented conversion. Otherwise convert directly.
      let required;
      if (normalizeUnit(ing.unit) === normalizeUnit(ing.purchase_unit) && Number(ing.conversion_qty) > 0) {
        required = qty * Number(ing.conversion_qty);
      } else {
        required = convertUnit(qty, ing.unit, stockUnit);
      }
      return {
        ingredient_id: ing.id,
        inventory_item_id: ing.inventory_item_id,
        name: ing.item_name || ing.source_name,
        recipe_qty: Number(ing.quantity) || 0,
        recipe_unit: ing.unit,
        stock_unit: stockUnit,
        required_qty: required, // null => unit mismatch
        available: Number(ing.store_stock) || 0,
        unit_mismatch: required === null,
      };
    });
    return { menu_item_id: menuItemId, servings, recipe_id: recipe.id, ingredients, has_recipe: true };
  }

  checkAvailability(menuItemId, servings = 1) {
    const t = this.theoreticalConsumption(menuItemId, servings);
    const shortfalls = t.ingredients
      .filter(i => i.unit_mismatch || i.required_qty === null || i.required_qty > i.available)
      .map(i => ({
        inventory_item_id: i.inventory_item_id,
        name: i.name,
        required: i.required_qty,
        available: i.available,
        unit: i.stock_unit,
        unit_mismatch: i.unit_mismatch,
      }));
    return { ok: shortfalls.length === 0 && t.has_recipe, has_recipe: t.has_recipe, shortfalls, consumption: t };
  }

  // Max servings preparable from current stock (floor of min available/required).
  preparableQuantity(menuItemId) {
    const t = this.theoreticalConsumption(menuItemId, 1);
    if (!t.has_recipe || t.ingredients.length === 0) return null;
    let max = Infinity;
    for (const i of t.ingredients) {
      if (i.unit_mismatch || !i.required_qty || i.required_qty <= 0) return 0;
      max = Math.min(max, Math.floor(i.available / i.required_qty));
    }
    return max === Infinity ? 0 : max;
  }

  // Recipe cost: sum(ingredient consumption-unit qty × cost per consumption unit).
  // cost_per_unit is per PURCHASE unit → divide by conversion_qty.
  recipeCost(menuItemId) {
    const recipe = this.getRecipeForMenuItem(menuItemId);
    if (!recipe) return null;
    let cost = 0;
    let incomplete = false;
    for (const ing of recipe.ingredients) {
      const conv = Number(ing.conversion_qty) || 0;
      const costPerPurchase = Number(ing.cost_per_unit) || 0;
      if (conv <= 0 || costPerPurchase <= 0) { incomplete = true; continue; }
      const costPerConsumption = costPerPurchase / conv;
      const qty = convertUnit(Number(ing.quantity) || 0, ing.unit, ing.consumption_unit || ing.unit);
      if (qty === null) { incomplete = true; continue; }
      cost += qty * costPerConsumption;
    }
    return { cost: Number(cost.toFixed(2)), incomplete };
  }

  // ---- Atomic consumption ----
  // Validates ALL ingredient stock first, then consumes each via
  // StockService.consumeFromStore inside one transaction. Any failure
  // rolls back everything — never a partial recipe.
  consumeForMenuItem(menuItemId, servings = 1, { referenceType = 'recipe', referenceId = null, billItemId = null, orderItemId = null, allowNegative = false } = {}) {
    const check = this.checkAvailability(menuItemId, servings);
    if (!check.has_recipe) {
      throw new Error(`No active recipe for menu item ${menuItemId}`);
    }
    if (!check.ok && !allowNegative) {
      const names = check.shortfalls.map(s => `${s.name} (need ${s.required}, have ${s.available}${s.unit_mismatch ? ', unit mismatch' : ''})`).join('; ');
      throw new Error(`Insufficient stock for recipe: ${names}`);
    }
    const movements = [];
    this._inTransaction(() => {
      for (const ing of check.consumption.ingredients) {
        const r = this.stockService.consumeFromStore({
          inventoryItemId: ing.inventory_item_id,
          quantity: ing.required_qty,
          referenceType,
          referenceId,
          orderItemId,
          billItemId,
          allowNegative,
        });
        movements.push(r);
      }
    });
    return { success: true, menu_item_id: menuItemId, servings, movements };
  }
}

module.exports = { RecipeService, convertUnit, unitInfo, normalizeUnit };
