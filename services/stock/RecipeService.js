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
  gms: { base: 'gm', factor: 1 }, gr: { base: 'gm', factor: 1 },
  kg: { base: 'gm', factor: 1000 }, kilo: { base: 'gm', factor: 1000 }, kilos: { base: 'gm', factor: 1000 },
  ml: { base: 'ml', factor: 1 },
  l: { base: 'ml', factor: 1000 }, ltr: { base: 'ml', factor: 1000 }, litre: { base: 'ml', factor: 1000 }, liter: { base: 'ml', factor: 1000 },
  litres: { base: 'ml', factor: 1000 }, liters: { base: 'ml', factor: 1000 }, lts: { base: 'ml', factor: 1000 },
  piece: { base: 'piece', factor: 1 }, pieces: { base: 'piece', factor: 1 },
  pc: { base: 'piece', factor: 1 }, pcs: { base: 'piece', factor: 1 },
  nos: { base: 'piece', factor: 1 }, pic: { base: 'piece', factor: 1 },
  nag: { base: 'piece', factor: 1 }, nags: { base: 'piece', factor: 1 },
  dozen: { base: 'piece', factor: 12 }, dz: { base: 'piece', factor: 12 },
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

  upsertRecipe(menuItemId, { name = '', source = '', source_item_id = null, yield_servings = 1, ingredients = [] }) {
    const yld = Number(yield_servings) > 0 ? Number(yield_servings) : 1;
    // Saving a real recipe always clears the "no stock tracking" flag.
    if (ingredients.length) {
      this._exec('UPDATE menu_items SET recipe_exempt = 0 WHERE id = ?', [menuItemId]);
    }
    const existing = this._one('SELECT id FROM recipes WHERE menu_item_id = ?', [menuItemId]);
    let recipeId;
    if (existing) {
      recipeId = existing.id;
      this._exec(
        "UPDATE recipes SET name=?, source=?, source_item_id=?, yield_servings=?, is_active=1, updated_at=datetime('now','localtime') WHERE id=?",
        [name, source, source_item_id, yld, recipeId]
      );
      this._exec('DELETE FROM recipe_ingredients WHERE recipe_id = ?', [recipeId]);
    } else {
      this._exec(
        'INSERT INTO recipes (menu_item_id, name, source, source_item_id, yield_servings) VALUES (?, ?, ?, ?, ?)',
        [menuItemId, name, source, source_item_id, yld]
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

  // Toggle the "no stock tracking" flag. Turning it ON also deactivates any
  // existing recipe so stale mappings can't silently deduct.
  setRecipeExempt(menuItemId, exempt) {
    this._inTransaction(() => {
      this._exec('UPDATE menu_items SET recipe_exempt = ? WHERE id = ?', [exempt ? 1 : 0, menuItemId]);
      if (exempt) {
        this._exec(
          "UPDATE recipes SET is_active = 0 WHERE menu_item_id = ?",
          [menuItemId]
        );
      }
    });
    return { success: true };
  }

  // ---- Resolution ----
  // Required quantity of each ingredient (in the item's consumption unit)
  // to produce `servings` of the menu item.
  theoreticalConsumption(menuItemId, servings = 1) {
    const recipe = this.getRecipeForMenuItem(menuItemId);
    if (!recipe) return { menu_item_id: menuItemId, servings, ingredients: [], has_recipe: false };
    const yld = Number(recipe.yield_servings) > 0 ? Number(recipe.yield_servings) : 1;
    const ingredients = recipe.ingredients.map((ing) => {
      const stockUnit = ing.consumption_unit || ing.unit || 'piece';
      // Stored qty is per BATCH — per-serving consumption divides by yield.
      const qty = (Number(ing.quantity) || 0) * servings / yld;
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
    const yld = Number(recipe.yield_servings) > 0 ? Number(recipe.yield_servings) : 1;
    let cost = 0;
    let incomplete = false;
    for (const ing of recipe.ingredients) {
      const conv = Number(ing.conversion_qty) || 0;
      const costPerPurchase = Number(ing.cost_per_unit) || 0;
      if (conv <= 0 || costPerPurchase <= 0) { incomplete = true; continue; }
      const costPerConsumption = costPerPurchase / conv;
      const qty = convertUnit((Number(ing.quantity) || 0) / yld, ing.unit, ing.consumption_unit || ing.unit);
      if (qty === null) { incomplete = true; continue; }
      cost += qty * costPerConsumption;
    }
    return { cost: Number(cost.toFixed(2)), incomplete };
  }

  // ---- List (Item Recipes screen) ----
  // Every menu item with its recipe resolved inline. Kitchen items carry their
  // recipes row; bar items expose their implicit recipe — the linked bottle
  // plus peg_size_ml — as a one-ingredient equivalent. Cost / preparable math
  // mirrors recipeCost / preparableQuantity / theoreticalConsumption exactly.
  // scope: 'kitchen' | 'bar' | undefined(all). The Item Recipes screen is a
  // kitchen tool — bar rows are implicit bottle links managed in Bar Stock.
  listAll(scope) {
    // is_parent_brand lands at schema v50 — absent on older/minimal schemas.
    const hasParent = this._hasColumn('inventory_items', 'is_parent_brand');
    const sideClause = scope === 'bar' ? "c.item_type = 'bar'"
      : scope === 'kitchen' ? "COALESCE(c.item_type, 'kitchen') <> 'bar'" : null;
    const items = this._all(
      `SELECT m.id, m.name, m.price, m.is_available, m.category_id, m.description,
              m.barcode, m.short_code, m.inventory_item_id, m.peg_size_ml,
              m.recipe_exempt,
              c.name AS category, c.item_type,
              r.id AS recipe_id, r.yield_servings,
              li.name AS linked_item, li.bottle_size_ml, li.unit AS linked_unit,
              li.store_stock AS linked_store, li.counter_stock AS linked_counter,
              li.current_stock AS linked_current, li.cost_per_unit AS linked_cost${hasParent ? ', li.is_parent_brand AS linked_shell' : ''}
       FROM menu_items m
       LEFT JOIN categories c ON c.id = m.category_id
       LEFT JOIN recipes r ON r.menu_item_id = m.id AND r.is_active = 1
       LEFT JOIN inventory_items li ON li.id = m.inventory_item_id
       ${sideClause ? `WHERE ${sideClause}` : ''}
       ORDER BY CASE WHEN c.item_type = 'bar' THEN 1 ELSE 0 END, c.name, m.name`
    );

    const ings = this._all(
      `SELECT ri.recipe_id, ri.id AS ingredient_id, ri.inventory_item_id, ri.quantity, ri.unit,
              ri.source_name, ri.sort_order,
              ii.name AS item_name, ii.store_stock, ii.consumption_unit, ii.purchase_unit,
              ii.conversion_qty, ii.cost_per_unit
       FROM recipe_ingredients ri
       JOIN recipes r ON r.id = ri.recipe_id AND r.is_active = 1
       LEFT JOIN inventory_items ii ON ri.inventory_item_id = ii.id
       ORDER BY ri.sort_order, ri.id`
    );
    const byRecipe = {};
    for (const g of ings) (byRecipe[g.recipe_id] ||= []).push(g);

    return items.map((m) => {
      const isBar = m.item_type === 'bar';
      // Dish shadow self-link — the menu item's own inv row is a bookkeeping
      // row that kitchen menu items point back at, not real stock. Same
      // detection as inventory.getAll's dish_link. Stripped from the
      // classification so dishes surface as recipe gaps ('none'), while
      // links to real packaged goods still count as stock tracking.
      const shadowLink = !isBar && !m.recipe_id && m.inventory_item_id
        ? (this._one(`SELECT COUNT(*) AS c FROM menu_items mi
            JOIN categories c ON c.id = mi.category_id
            WHERE mi.inventory_item_id = ? AND COALESCE(c.item_type,'kitchen') <> 'bar'`,
            [m.inventory_item_id])?.c || 0) > 0
        : false;
      const out = {
        id: m.id, name: m.name, price: m.price, is_available: m.is_available,
        category_id: m.category_id, description: m.description,
        barcode: m.barcode, short_code: m.short_code,
        inventory_item_id: m.inventory_item_id, peg_size_ml: m.peg_size_ml,
        category: m.category || '—', item_type: m.item_type || 'kitchen',
        recipe_id: m.recipe_id || null,
        recipe_exempt: Number(m.recipe_exempt) || 0,
        shadow_link: shadowLink,
        kind: 'none', ingredients: [], ingredient_count: 0,
        preparable: null, cost: null, cost_incomplete: false, unmatched: 0,
      };

      if (m.recipe_id) {
        out.kind = 'recipe';
        out.yield_servings = Number(m.yield_servings) > 0 ? Number(m.yield_servings) : 1;
        const list = byRecipe[m.recipe_id] || [];
        const yld = out.yield_servings;
        out.ingredients = list.map((ing) => {
          const stockUnit = ing.consumption_unit || ing.unit || 'piece';
          // Stored qty is per batch — expose both batch qty and per-serving
          // required so the screen matches deduction exactly.
          const qty = Number(ing.quantity) || 0;
          const perServing = qty / yld;
          const required = (normalizeUnit(ing.unit) === normalizeUnit(ing.purchase_unit) && Number(ing.conversion_qty) > 0)
            ? perServing * Number(ing.conversion_qty)
            : convertUnit(perServing, ing.unit, stockUnit);
          let piece = null;
          const conv = Number(ing.conversion_qty) || 0;
          const cpp = Number(ing.cost_per_unit) || 0;
          if (conv > 0 && cpp > 0) {
            const cq = convertUnit(perServing, ing.unit, ing.consumption_unit || ing.unit);
            if (cq !== null) piece = cq * cpp / conv;
          }
          return {
            ingredient_id: ing.ingredient_id,
            inventory_item_id: ing.inventory_item_id,
            name: ing.item_name || ing.source_name || '(unmatched)',
            qty, unit: ing.unit, stock_unit: stockUnit,
            required, available: Number(ing.store_stock) || 0,
            unit_mismatch: required === null, _pieceCost: piece,
          };
        });
        out.ingredient_count = out.ingredients.length;
        out.unmatched = out.ingredients.filter(i => !i.inventory_item_id).length;
        let cost = 0, inc = false;
        for (const i of out.ingredients) { if (i._pieceCost === null) inc = true; else cost += i._pieceCost; }
        out.cost_incomplete = inc;
        out.cost = out.ingredient_count ? Number(cost.toFixed(2)) : null;
        if (out.ingredient_count) {
          let max = Infinity, bad = false;
          for (const i of out.ingredients) {
            if (i.unit_mismatch || !i.required || i.required <= 0) { bad = true; break; }
            max = Math.min(max, Math.floor(i.available / i.required));
          }
          out.preparable = bad ? 0 : (max === Infinity ? 0 : max);
        }
        out.ingredients.forEach(i => delete i._pieceCost);
      } else if (out.recipe_exempt && !shadowLink) {
        // Flagged "no stock tracking" — packaged goods, ready-serve items.
        // A dish whose only "stock" is its own shadow row falls through to
        // 'none' — the exempt flag can't mask a recipe gap.
        out.kind = 'exempt';
      } else if (isBar && m.inventory_item_id && m.linked_item) {
        out.kind = 'bottle';
        const peg = Number(m.peg_size_ml) || 0;
        const bsz = Number(m.bottle_size_ml) || 0;
        // v59 — peg rows link to the brand shell; stock lives on sub-brand
        // children (pours draw counter stock in pour-priority order).
        let linkedUnits = Number(m.linked_current) || 0;
        let linkedCost = Number(m.linked_cost) || 0;
        if (hasParent && Number(m.linked_shell)) {
          const agg = this._one(
            `SELECT (SELECT COALESCE(SUM(counter_stock),0) FROM inventory_items WHERE parent_item_id = ?) AS s,
                    (SELECT cost_per_unit FROM inventory_items WHERE parent_item_id = ?
                     ORDER BY COALESCE(pour_priority,999999), id LIMIT 1) AS c`,
            [m.inventory_item_id, m.inventory_item_id]
          );
          linkedUnits = Number(agg?.s) || 0;
          linkedCost = Number(agg?.c) || 0;
        }
        const availMl = Math.round(linkedUnits * bsz);
        out.ingredients = [{
          inventory_item_id: m.inventory_item_id,
          name: `${m.linked_item}${bsz ? ` (${bsz}ml)` : ''}`,
          qty: peg || 1, unit: peg ? 'ML' : (m.linked_unit || 'BTL'),
          stock_unit: 'ML', required: peg || null,
          available: availMl, unit_mismatch: false,
        }];
        out.ingredient_count = 1;
        out.preparable = peg > 0 ? Math.max(0, Math.floor(availMl / peg)) : null;
        const cb = linkedCost;
        if (peg > 0 && bsz > 0 && cb > 0) out.cost = Number((peg * cb / bsz).toFixed(2));
        else out.cost_incomplete = true;
      } else if (!isBar && m.inventory_item_id && m.linked_item && !shadowLink) {
        // Kitchen linked item — a sellable tied to a real stock row
        // (packaged goods: cigarettes, bottled water, soda…). Consumes 1
        // unit of the linked inventory directly, no recipe needed.
        // Dishes whose link is their own shadow row don't reach here —
        // they surface as 'none' (recipe gap) instead.
        out.kind = 'linked';
        const unit = m.linked_unit || 'pieces';
        const avail = Number(m.linked_store) || 0;
        out.ingredients = [{
          inventory_item_id: m.inventory_item_id,
          name: m.linked_item,
          qty: 1, unit,
          stock_unit: unit, required: 1,
          available: avail, unit_mismatch: false,
        }];
        out.ingredient_count = 1;
        out.preparable = Math.max(0, Math.floor(avail));
        const lc = Number(m.linked_cost) || 0;
        if (lc > 0) out.cost = Number(lc.toFixed(2));
        else out.cost_incomplete = true;
      }
      return out;
    });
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
